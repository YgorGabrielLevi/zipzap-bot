import fs from 'fs'
import { PREFIXO, TEMPO_QUIZ, TEMPO_ADEDONHA, TEMPO_EMBARALHADA, TEMPO_NUMERO, PRECO_ASSINATURA } from './config.js'
import {
  PALAVRAS_FORCA, PERGUNTAS_QUIZ, EU_NUNCA, VERDADES, DESAFIOS,
  CATEGORIAS_ADEDONHA, LETRAS_ADEDONHA, BANDEIRAS
} from './dados.js'
import { ehAdmin } from './extras.js'
import { rodapeReserva } from './reserva.js'
import { grupoAtivo, expiraEm, formatarData, restantesHoje } from './licencas.js'

// ---------- utilidades ----------
const sortear = (lista) => lista[Math.floor(Math.random() * lista.length)]
const normalizar = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const LETRAS_OPCAO = ['A', 'B', 'C', 'D']

// ---------- sorteio sem repetição (baralho por grupo, salvo em baralhos.json) ----------
// Embaralha a lista inteira e vai tirando uma por vez; só repete depois que tudo saiu.
// Se a lista mudar de tamanho (você editou o dados.js), o baralho é refeito.
const ARQ_BARALHOS = './baralhos.json'
let baralhos = {}
try { baralhos = JSON.parse(fs.readFileSync(ARQ_BARALHOS, 'utf8')) } catch { baralhos = {} }
const salvarBaralhos = () => { try { fs.writeFileSync(ARQ_BARALHOS, JSON.stringify(baralhos)) } catch {} }

function embaralharIndices(n) {
  const a = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const k = Math.floor(Math.random() * (i + 1));
    [a[i], a[k]] = [a[k], a[i]]
  }
  return a
}

function sortearDe(grupo, chave, lista) {
  if (!lista.length) return undefined
  baralhos[grupo] ??= {}
  let b = baralhos[grupo][chave]
  if (!b || b.n !== lista.length || !b.fila.length) {
    const ultimo = b?.ultimo
    const fila = embaralharIndices(lista.length)
    // evita que o último da rodada anterior seja o primeiro da próxima
    if (fila.length > 1 && fila[fila.length - 1] === ultimo) [fila[0], fila[fila.length - 1]] = [fila[fila.length - 1], fila[0]]
    b = baralhos[grupo][chave] = { n: lista.length, fila, ultimo }
  }
  const i = b.fila.pop()
  b.ultimo = i
  salvarBaralhos()
  return lista[i]
}

// jogo ativo por grupo: { tipo, ... }
const jogos = new Map()
export const jogoAtivo = (jid) => jogos.has(jid)

// ---------- ranking por jogo (salvo em ranking.json) ----------
// formato: ranking[grupo][jogo][usuario] = { nome, pontos }
const JOGOS_COM_PONTOS = { forca: '🪢 FORCA', quiz: '❓ QUIZ', adedonha: '✍️ ADEDONHA', embaralhada: '🔀 EMBARALHADA', numero: '🔢 NÚMERO', bandeira: '🚩 BANDEIRA' }
const ARQ_RANKING = './ranking.json'
let ranking = {}
try { ranking = JSON.parse(fs.readFileSync(ARQ_RANKING, 'utf8')) } catch { ranking = {} }
// descarta o formato antigo (ranking único por grupo)
for (const g of Object.keys(ranking)) {
  if (Object.values(ranking[g]).some((v) => typeof v?.pontos === 'number')) ranking[g] = {}
}
const salvarRanking = () => fs.writeFileSync(ARQ_RANKING, JSON.stringify(ranking, null, 2))

function darPontos(grupo, jogo, usuario, nome, pontos) {
  ranking[grupo] ??= {}
  ranking[grupo][jogo] ??= {}
  const r = ranking[grupo][jogo]
  r[usuario] ??= { nome, pontos: 0 }
  r[usuario].nome = nome || r[usuario].nome
  r[usuario].pontos += pontos
  somarCampeonato(grupo, usuario, nome, pontos)
  salvarRanking()
  return r[usuario].pontos
}

// ---------- CAMPEONATO: quem chegar primeiro na meta ganha ----------
// salvo em ranking[grupo]._campeonato = { meta, inicio, placar: { usuario: { nome, pontos } }, vencedor }
const camp = (grupo) => ranking[grupo]?._campeonato

function somarCampeonato(grupo, usuario, nome, pontos) {
  const c = camp(grupo)
  if (!c || c.vencedor) return
  c.placar[usuario] ??= { nome, pontos: 0 }
  c.placar[usuario].nome = nome || c.placar[usuario].nome
  c.placar[usuario].pontos += pontos
  if (c.placar[usuario].pontos >= c.meta) c.vencedor = usuario
}

function barra(pontos, meta) {
  const cheio = Math.min(10, Math.floor((pontos / meta) * 10))
  return '🟩'.repeat(cheio) + '⬜'.repeat(10 - cheio)
}

function placarCampeonato(c, limite = 10) {
  const medalhas = ['🥇', '🥈', '🥉']
  const lista = Object.values(c.placar).sort((a, b) => b.pontos - a.pontos).slice(0, limite)
  if (!lista.length) return '_Ninguém pontuou ainda. Bora jogar!_'
  return lista.map((u, i) =>
    `${medalhas[i] || `${i + 1}.`} *${u.nome}* — ${Math.min(u.pontos, c.meta)}/${c.meta}\n${barra(u.pontos, c.meta)}`).join('\n')
}

// chamado no fim de cada jogo: se alguém bateu a meta, anuncia o campeão e encerra
async function checarCampeonato(sock, jid) {
  const c = camp(jid)
  if (!c?.vencedor) return false
  const v = c.vencedor
  const final = placarCampeonato(c, 3)
  ranking[jid].ultimoCampeao = { nome: c.placar[v].nome, meta: c.meta, quando: Date.now() }
  delete ranking[jid]._campeonato
  salvarRanking()
  await enviar(sock, jid,
    `🏆🏆🏆 *TEMOS UM CAMPEÃO!* 🏆🏆🏆\n\n` +
    `👑 ${marcar(v)} chegou primeiro aos *${c.meta} pontos* e venceu o campeonato! 🎉\n\n` +
    `*Pódio final:*\n${final}\n\n` +
    `Nova disputa? Um admin manda *${PREFIXO}campeonato ${c.meta}*`, [v])
  return true
}

async function comandoCampeonato(sock, jid, usuario, args) {
  const a = normalizar(args)
  const c = camp(jid)

  // !campeonato  → mostra o placar
  if (!a) {
    if (!c) {
      const u = ranking[jid]?.ultimoCampeao
      return enviar(sock, jid,
        `🏁 *CAMPEONATO*\n\nNenhuma disputa rolando agora.\n\n` +
        `Um admin começa com *${PREFIXO}campeonato 100* — todos os pontos de *qualquer jogo* contam, e quem chegar primeiro na meta ganha! 🏆` +
        (u ? `\n\n👑 Último campeão: *${u.nome}* (meta ${u.meta})` : ''))
    }
    return enviar(sock, jid, `🏁 *CAMPEONATO* — meta: *${c.meta} pontos*\n\n${placarCampeonato(c)}\n\n_Vale ponto de forca, quiz, adedonha, embaralhada, número e bandeira!_`)
  }

  if (!(await ehAdmin(sock, jid, usuario))) return enviar(sock, jid, '⚠️ Só admins podem começar ou encerrar o campeonato.')

  // !campeonato parar
  if (['parar', 'cancelar', 'encerrar', 'fim'].includes(a)) {
    if (!c) return enviar(sock, jid, 'Não tem campeonato rolando.')
    const placar = placarCampeonato(c, 3)
    delete ranking[jid]._campeonato
    salvarRanking()
    return enviar(sock, jid, `⛔ Campeonato encerrado sem campeão.\n\n*Como estava:*\n${placar}`)
  }

  // !campeonato 100
  const meta = parseInt(a, 10)
  if (!Number.isInteger(meta) || meta < 10 || meta > 10000) {
    return enviar(sock, jid, `Use *${PREFIXO}campeonato 100* (meta de 10 a 10000 pontos) ou *${PREFIXO}campeonato parar*`)
  }
  if (c) return enviar(sock, jid, `⚠️ Já tem um campeonato até *${c.meta}* rolando! Veja com *${PREFIXO}campeonato* ou encerre com *${PREFIXO}campeonato parar*.`)
  ranking[jid] ??= {}
  ranking[jid]._campeonato = { meta, inicio: Date.now(), placar: {}, vencedor: null }
  salvarRanking()
  return enviar(sock, jid,
    `🏁 *CAMPEONATO VALENDO!* 🏁\n\n` +
    `🎯 Meta: *${meta} pontos*\n` +
    `🎮 Vale ponto de *qualquer jogo*: forca, quiz, adedonha, embaralhada, número e bandeira\n` +
    `🏆 Quem chegar primeiro na meta *vence*!\n\n` +
    `Todo mundo começa do zero. Placar: *${PREFIXO}campeonato*\n\nBora! Manda *${PREFIXO}quiz* ou *${PREFIXO}forca* 🔥`)
}

// ranking geral: soma de todos os jogos
function rankingGeral(jid) {
  const soma = {}
  for (const j of Object.keys(JOGOS_COM_PONTOS)) {
    for (const [u, v] of Object.entries(ranking[jid]?.[j] || {})) {
      soma[u] ??= { nome: v.nome, pontos: 0 }
      soma[u].pontos += v.pontos
    }
  }
  return Object.values(soma).sort((a, b) => b.pontos - a.pontos)
}

// ---------- envio ----------
const enviar = (sock, jid, text, mentions) =>
  sock.sendMessage(jid, mentions ? { text, mentions } : { text })

const marcar = (id) => '@' + id.split('@')[0].split(':')[0]

async function membrosDoGrupo(sock, jid) {
  const meta = await sock.groupMetadata(jid)
  const meusIds = [sock.user?.id, sock.user?.lid]
    .filter(Boolean)
    .map((i) => i.split('@')[0].split(':')[0])
  return meta.participants
    .map((p) => p.id)
    .filter((id) => !meusIds.includes(id.split('@')[0].split(':')[0]))
}

// envia a mensagem de fim de jogo e, em seguida, o ranking
async function encerrou(sock, jid, texto, jogo) {
  await enviar(sock, jid, texto)
  await mostrarRanking(sock, jid, jogo)
}

// ---------- menu ----------
const L = '━━━━━━━━━━━━━━'
// linha no fim do !menu: quanto ainda resta no grátis (ou até quando vai o Premium)
function statusPlano(jid) {
  if (!jid.endsWith('@g.us')) return ''
  if (grupoAtivo(jid)) {
    const ate = expiraEm(jid)
    return `\n━━━━━━━━━━━━━━\n💎 *Premium ativo*${ate && ate < 4e12 ? ` até *${formatarData(ate)}*` : ' ♾️'} — tudo liberado!`
  }
  const r = restantesHoje(jid)
  return `\n━━━━━━━━━━━━━━\n🆓 *Hoje ainda restam:* ${r.jogos} jogo${r.jogos === 1 ? '' : 's'} e ${r.figurinhas} figurinha${r.figurinhas === 1 ? '' : 's'} grátis\n` +
    `💎 Sem limite + 🔊 figurinha com som: *${PREFIXO}assinar* (R$ ${PRECO_ASSINATURA.toFixed(2).replace('.', ',')}/mês)`
}

const MENU = `⚡ *ZIPZAP* 🎲 — o bot do seu grupo
${L}
🎮 *JOGOS*
🪢 *${PREFIXO}forca* — adivinhe a palavra
     ↳ mande uma letra ou chute a palavra inteira
❓ *${PREFIXO}quiz* — pergunta de A a D
✍️ *${PREFIXO}adedonha* — o famoso Stop
     ↳ responda com *${PREFIXO}r* e grite *${PREFIXO}stop*
🔀 *${PREFIXO}embaralhada* — desembaralhe a palavra
🔢 *${PREFIXO}numero* — adivinhe de 1 a 100
🚩 *${PREFIXO}bandeira* — de qual país é essa bandeira?
⛔ *${PREFIXO}parar* — encerra o jogo atual
${L}
🎉 *BRINCADEIRAS*
🍻 *${PREFIXO}eununca* — uma frase de "Eu nunca"
🎯 *${PREFIXO}vd* — verdade ou desafio em rodadas
     ↳ o sorteado responde *verdade* ou *desafio*, cumpre e o bot chama o próximo
     ↳ *${PREFIXO}pular* passa a vez | *${PREFIXO}parar* encerra
🎁 *${PREFIXO}sorteio* [prêmio] — sorteia um membro
${L}
🖼️ *FIGURINHAS*
🖼️ *${PREFIXO}fig* — foto ou vídeo vira figurinha
     ↳ use na legenda ou respondendo a mídia
🔊 *${PREFIXO}figsom* — vídeo vira figurinha *COM SOM* 💎
     ↳ a galera clica e ouve o áudio. *NOVO!*
${L}
🏆 *RANKING*
📊 *${PREFIXO}ranking* [jogo] — placar de cada jogo
⭐ *${PREFIXO}ranking geral* — soma de todos os jogos
🏁 *${PREFIXO}campeonato* — placar da disputa
     ↳ admin: *${PREFIXO}campeonato 100* — quem chegar a 100 primeiro vence!
🧹 *${PREFIXO}zerar* [jogo] — zera o placar _(admins)_
${L}
🛠️ *UTILIDADES* 💎
📢 *${PREFIXO}todos* [msg] — marca todo mundo _(admins)_
⏰ *${PREFIXO}lembrete* 20:30 texto — ou 15m, 2h
🚫 *${PREFIXO}antilink* — apaga links _(admins)_
👋 *${PREFIXO}boasvindas* — recepção automática _(admins)_
${L}
💎 *PLANO*
📋 *${PREFIXO}plano* — grátis ou premium?
💳 *${PREFIXO}assinar* — premium via Pix
🎟️ *${PREFIXO}ativar* CODIGO — ativar com código
🎁 *${PREFIXO}indicar* — indique e ganhe premium`

// ---------- FORCA ----------
const EMOJI_DICA = {
  fruta: '🍍', animal: '🐾', objeto: '📦', cidade: '🏙️', 'país': '🌎', pais: '🌎', comida: '🍲',
  esporte: '⚽', 'profissão': '👷', profissao: '👷', 'instrumento musical': '🎸', natureza: '🌈',
  transporte: '🚗', 'corpo humano': '🫀', 'casa': '🏠', 'roupa': '👕', 'cor': '🎨', 'brincadeira': '🪀'
}
const PALAVRAS_EMBARALHADA = PALAVRAS_FORCA.filter((p) => !/[\s-]/.test(p.palavra))
const emojiDica = (dica) => EMOJI_DICA[dica.toLowerCase()] || '💡'

// boneco por número de erros (0 a 6)
function boneco(erros, perdeu) {
  const cabeca = erros >= 1 ? (perdeu ? '😵' : erros >= 4 ? '😰' : '😮') : ' '
  const corpo = erros >= 2 ? '|' : ' '
  const bEsq = erros >= 3 ? '/' : ' '
  const bDir = erros >= 4 ? '\\' : ' '
  const pEsq = erros >= 5 ? '/' : ' '
  const pDir = erros >= 6 ? '\\' : ' '
  return [
    '┌────┐',
    `│    ${cabeca}`,
    `│   ${bEsq}${corpo}${bDir}`,
    `│   ${pEsq} ${pDir}`,
    '┴───────'
  ].join('\n')
}

function palavraVisivel(j, revelar = false) {
  return [...j.palavra].map((c) => {
    const n = normalizar(c)
    if (!/[a-z]/.test(n)) return c === ' ' ? '  ' : c
    return revelar || j.acertos.has(n) ? c.toUpperCase() : '_'
  }).join(' ')
}

function desenharForca(j, aviso = '', perdeu = false, revelar = perdeu) {
  const erradas = j.erradas.length ? j.erradas.join(' ').toUpperCase() : '—'
  return (
    `🪢 *FORCA* — dica: ${emojiDica(j.dica)} *${j.dica}*\n\n` +
    '```\n' + boneco(j.erros, perdeu) + '\n```\n\n' +
    `*${palavraVisivel(j, revelar)}*\n\n` +
    `❌ Erros (${j.erros}/6): ${erradas}` +
    (aviso ? `\n\n${aviso}` : '')
  )
}

// lembrete de como jogar, mostrado em toda jogada enquanto a forca está rolando
const DICA_CHUTE = (j) =>
  `🔤 Mande *uma letra* (ex: *A*)\n` +
  `🎯 *Sabe a palavra?* Mande ela *inteira* para chutar e ganhar *+15 pts*!\n` +
  `     ↳ tem *${soLetras(j.palavra).length} letras* — chute errado custa 1 vida`

function forcaCompleta(j) {
  return [...normalizar(j.palavra)].every((c) => !/[a-z]/.test(c) || j.acertos.has(c))
}

// tamanho da palavra só com letras (sem espaço/hífen) — usado para reconhecer chutes sem "!chute"
const soLetras = (t) => normalizar(t).replace(/[^a-z]/g, '')
export const pareceChuteForca = (j, texto) =>
  /^[\p{L}\s-]+$/u.test(texto.trim()) && soLetras(texto).length === soLetras(j.palavra).length && soLetras(texto).length > 1

async function iniciarForca(sock, jid) {
  const { palavra, dica } = sortearDe(jid, 'forca', PALAVRAS_FORCA)
  const j = { tipo: 'forca', jid, palavra, dica, acertos: new Set(), erradas: [], erros: 0 }
  jogos.set(jid, j)
  await enviar(sock, jid, desenharForca(j, `━━━━━━━━━━━━━━\n${DICA_CHUTE(j)}`))
}

const responder = (sock, jid, m, text) => sock.sendMessage(jid, { text }, m ? { quoted: m } : undefined)

async function letraForca(sock, jid, j, letra, usuario, nome, m) {
  if (jogos.get(jid) !== j) return // o jogo já acabou
  if (j.acertos.has(letra) || j.erradas.includes(letra)) {
    return responder(sock, jid, m, `🔁 A letra *${letra.toUpperCase()}* já foi!`)
  }
  if (normalizar(j.palavra).includes(letra)) {
    j.acertos.add(letra)
    darPontos(jid, 'forca', usuario, nome, 1)
    if (forcaCompleta(j)) {
      jogos.delete(jid)
      const total = darPontos(jid, 'forca', usuario, nome, 10)
      await responder(sock, jid, m, `🎉 *${nome}* acertou a palavra *${j.palavra.toUpperCase()}*!\n+10 pontos (total: ${total})\n\n🏁 *Fim de jogo!* Pra jogar de novo, manda *${PREFIXO}forca*`)
      return mostrarRanking(sock, jid, 'forca')
    }
    return responder(sock, jid, m, desenharForca(j, `✅ Tem *${letra.toUpperCase()}*!`))
  }
  j.erradas.push(letra)
  j.erros++
  if (j.erros >= 6) {
    jogos.delete(jid)
    await responder(sock, jid, m, desenharForca(j, `💀 Enforcado! A palavra era *${j.palavra.toUpperCase()}*.\n\n🏁 *Fim de jogo!* Pra jogar de novo, manda *${PREFIXO}forca*`, true))
    return mostrarRanking(sock, jid, 'forca')
  }
  return responder(sock, jid, m, desenharForca(j, `❌ Não tem *${letra.toUpperCase()}*.`))
}

async function chuteForca(sock, jid, j, chute, usuario, nome, m) {
  if (jogos.get(jid) !== j) return // o jogo já acabou
  if (soLetras(chute) === soLetras(j.palavra)) {
    jogos.delete(jid)
    const total = darPontos(jid, 'forca', usuario, nome, 15)
    await responder(sock, jid, m, `🎯 *${nome}* acertou a palavra *${j.palavra.toUpperCase()}*!\n+15 pontos (total: ${total})\n\n🏁 *Fim de jogo!* Pra jogar de novo, manda *${PREFIXO}forca*`)
    return mostrarRanking(sock, jid, 'forca')
  }
  j.erros++
  if (j.erros >= 6) {
    jogos.delete(jid)
    await responder(sock, jid, m, desenharForca(j, `💀 Não é *${chute.toUpperCase()}* e... enforcado! A palavra era *${j.palavra.toUpperCase()}*.\n\n🏁 *Fim de jogo!* Pra jogar de novo, manda *${PREFIXO}forca*`, true))
    return mostrarRanking(sock, jid, 'forca')
  }
  return responder(sock, jid, m, desenharForca(j, `❌ Não é *${chute.toUpperCase()}*! Perdeu uma vida.`))
}

// ---------- utilidades de resposta ----------
const reagir = (sock, jid, m, emoji) => m ? sock.sendMessage(jid, { react: { text: emoji, key: m.key } }).catch(() => {}) : null
const LETRA_EMOJI = ['🅰️', '🅱️', '©️', '🇩']

// ---------- QUIZ ----------
async function iniciarQuiz(sock, jid) {
  const q = sortearDe(jid, 'quiz', PERGUNTAS_QUIZ)
  // embaralha as alternativas para a resposta certa não cair sempre na mesma letra
  const ordem = embaralharIndices(q.opcoes.length)
  const j = { tipo: 'quiz', pergunta: q.pergunta, opcoes: ordem.map((i) => q.opcoes[i]), resposta: ordem.indexOf(q.resposta), tentaram: new Set() }
  j.timer = setTimeout(async () => {
    if (jogos.get(jid) !== j) return
    jogos.delete(jid)
    await encerrou(sock, jid,
      `⏰ *Tempo esgotado!* Ninguém acertou.\n\n✅ Resposta: *${LETRAS_OPCAO[j.resposta]}) ${j.opcoes[j.resposta]}*\n\nManda *${PREFIXO}quiz* pra outra!`, 'quiz')
  }, TEMPO_QUIZ * 1000)
  jogos.set(jid, j)
  const opcoes = j.opcoes.map((o, i) => `${LETRA_EMOJI[i]}  ${o}`).join('\n')
  await enviar(sock, jid,
    `❓ *QUIZ* — ⏱️ ${TEMPO_QUIZ}s\n\n` +
    `*${j.pergunta}*\n\n${opcoes}\n\n` +
    `👉 Responda só a letra (A, B, C ou D). Cada um tem *1 chance*!`)
}

async function respostaQuiz(sock, jid, j, letra, usuario, nome, m) {
  if (j.tentaram.has(usuario)) return reagir(sock, jid, m, '🚫')
  j.tentaram.add(usuario)
  const idx = LETRAS_OPCAO.indexOf(letra.toUpperCase())
  if (idx === j.resposta) {
    clearTimeout(j.timer)
    jogos.delete(jid)
    const total = darPontos(jid, 'quiz', usuario, nome, 10)
    await responder(sock, jid, m,
      `✅ *${nome}* acertou!\n\n*${LETRAS_OPCAO[j.resposta]}) ${j.opcoes[j.resposta]}*\n\n+10 pontos (total: ${total})`)
    return mostrarRanking(sock, jid, 'quiz')
  }
  return reagir(sock, jid, m, '❌')
}

// ---------- ADEDONHA ----------
const EMOJI_CATEGORIA = { 'Nome': '👤', 'Animal': '🐾', 'Cidade/País': '🌎', 'Comida': '🍲', 'Objeto': '📦' }

async function iniciarAdedonha(sock, jid) {
  const letra = sortearDe(jid, 'adedonha', LETRAS_ADEDONHA)
  const j = { tipo: 'adedonha', letra, respostas: new Map() }
  j.timer = setTimeout(() => finalizarAdedonha(sock, jid, j), TEMPO_ADEDONHA * 1000)
  j.aviso = setTimeout(() => {
    if (jogos.get(jid) === j) enviar(sock, jid, `⏳ *Faltam 30 segundos!* Letra *${letra}* — ${j.respostas.size} jogador(es) já mandaram.`).catch(() => {})
  }, Math.max(0, TEMPO_ADEDONHA - 30) * 1000)
  jogos.set(jid, j)
  const cats = CATEGORIAS_ADEDONHA.map((c) => `${EMOJI_CATEGORIA[c] || '▫️'} ${c}`).join('\n')
  await enviar(sock, jid,
    `✍️ *ADEDONHA* — ⏱️ ${TEMPO_ADEDONHA}s\n\n` +
    `🔤 Letra: *${letra}*\n\n${cats}\n\n` +
    `👉 Responda tudo numa mensagem, nessa ordem, separado por vírgula:\n` +
    `*${PREFIXO}r* nome, animal, cidade, comida, objeto\n\n` +
    `🛑 Terminou? Grite *${PREFIXO}stop*!\n` +
    `🏅 Resposta única = 10 pts | repetida = 5 pts`)
}

async function respostaAdedonha(sock, jid, j, texto, usuario, nome, m) {
  const partes = texto.split(',').map((p) => p.trim())
  while (partes.length < CATEGORIAS_ADEDONHA.length) partes.push('')
  const jaTinha = j.respostas.has(usuario)
  j.respostas.set(usuario, { nome, partes: partes.slice(0, CATEGORIAS_ADEDONHA.length) })
  return reagir(sock, jid, m, jaTinha ? '🔄' : '✅')
}

async function finalizarAdedonha(sock, jid, j) {
  if (jogos.get(jid) !== j) return
  clearTimeout(j.timer)
  clearTimeout(j.aviso)
  jogos.delete(jid)
  if (j.respostas.size === 0) {
    return enviar(sock, jid, `✍️ Adedonha encerrada sem respostas. Bora de novo? *${PREFIXO}adedonha*`)
  }
  const L = normalizar(j.letra)
  const valida = (r) => normalizar(r).length >= 2 && normalizar(r).startsWith(L)

  const contagem = CATEGORIAS_ADEDONHA.map((_, i) => {
    const c = {}
    for (const { partes } of j.respostas.values()) {
      if (valida(partes[i])) c[normalizar(partes[i])] = (c[normalizar(partes[i])] || 0) + 1
    }
    return c
  })

  const resultados = []
  for (const [usuario, { nome, partes }] of j.respostas) {
    let pts = 0
    const det = partes.map((r, i) => {
      const cat = EMOJI_CATEGORIA[CATEGORIAS_ADEDONHA[i]] || '▫️'
      if (!valida(r)) return `${cat} ~${r || '—'}~ ❌`
      const p = contagem[i][normalizar(r)] > 1 ? 5 : 10
      pts += p
      return `${cat} ${r} ${p === 10 ? '🟢' : '🟡'} ${p}`
    })
    resultados.push({ usuario, nome, pts, det })
  }
  resultados.sort((a, b) => b.pts - a.pts)
  for (const r of resultados) r.total = darPontos(jid, 'adedonha', r.usuario, r.nome, r.pts)
  const medalhas = ['🥇', '🥈', '🥉']
  const blocos = resultados.map((r, i) =>
    `${medalhas[i] || '▪️'} *${r.nome}* — *${r.pts} pts*\n${r.det.join('\n')}`)
  await encerrou(sock, jid,
    `🛑 *STOP!* — Letra *${j.letra}*\n\n${blocos.join('\n\n')}\n\n` +
    `🟢 única (10) · 🟡 repetida (5) · ❌ inválida\n` +
    `_O bot não confere se a palavra existe — o grupo é o juiz!_ 😄`, 'adedonha')
}

// ---------- EMBARALHADA ----------
function embaralhar(palavra) {
  const letras = [...normalizar(palavra).replace(/[^a-z]/g, '')]
  let r
  do {
    r = [...letras]
    for (let i = r.length - 1; i > 0; i--) {
      const k = Math.floor(Math.random() * (i + 1));
      [r[i], r[k]] = [r[k], r[i]]
    }
  } while (r.join('') === letras.join('') && letras.length > 1)
  return r.join(' ').toUpperCase()
}

async function iniciarEmbaralhada(sock, jid) {
  const { palavra, dica } = sortearDe(jid, 'embaralhada', PALAVRAS_EMBARALHADA)
  const j = { tipo: 'embaralhada', palavra, dica }
  j.timer = setTimeout(async () => {
    if (jogos.get(jid) !== j) return
    jogos.delete(jid)
    await encerrou(sock, jid, `⏰ *Tempo esgotado!* A palavra era *${palavra.toUpperCase()}*.\nManda *${PREFIXO}embaralhada* pra outra!`, 'embaralhada')
  }, TEMPO_EMBARALHADA * 1000)
  jogos.set(jid, j)
  await enviar(sock, jid,
    `🔀 *EMBARALHADA* — ⏱️ ${TEMPO_EMBARALHADA}s\n\n` +
    `Dica: ${emojiDica(dica)} *${dica}*\n\n` +
    `*${embaralhar(palavra)}*\n\n` +
    `👉 Quem desembaralhar primeiro ganha *10 pontos*! É só mandar a palavra.`)
}

async function respostaEmbaralhada(sock, jid, j, texto, usuario, nome, m) {
  if (soLetras(texto) !== soLetras(j.palavra)) return reagir(sock, jid, m, '❌')
  clearTimeout(j.timer)
  jogos.delete(jid)
  const total = darPontos(jid, 'embaralhada', usuario, nome, 10)
  await responder(sock, jid, m, `🎉 *${nome}* desembaralhou: *${j.palavra.toUpperCase()}*!\n\n+10 pontos (total: ${total})`)
  return mostrarRanking(sock, jid, 'embaralhada')
}

// ---------- ADIVINHA O NÚMERO ----------
async function iniciarNumero(sock, jid) {
  const j = { tipo: 'numero', alvo: 1 + Math.floor(Math.random() * 100), tentativas: 0, min: 1, max: 100 }
  j.timer = setTimeout(async () => {
    if (jogos.get(jid) !== j) return
    jogos.delete(jid)
    await encerrou(sock, jid, `⏰ *Tempo esgotado!* O número era *${j.alvo}*.\nManda *${PREFIXO}numero* pra jogar de novo!`, 'numero')
  }, TEMPO_NUMERO * 1000)
  jogos.set(jid, j)
  await enviar(sock, jid,
    `🔢 *ADIVINHA O NÚMERO* — ⏱️ ${TEMPO_NUMERO}s\n\n` +
    `Pensei num número de *1 a 100* 🤫\n\n` +
    `👉 Mandem palpites! Eu digo se é *maior* ⬆️ ou *menor* ⬇️.\n` +
    `🏅 Quem acertar ganha mais pontos se acertar rápido!`)
}

async function palpiteNumero(sock, jid, j, n, usuario, nome, m) {
  if (n < 1 || n > 100) return reagir(sock, jid, m, '🤨')
  j.tentativas++
  if (n === j.alvo) {
    clearTimeout(j.timer)
    jogos.delete(jid)
    const pts = Math.max(3, 15 - j.tentativas)
    const total = darPontos(jid, 'numero', usuario, nome, pts)
    await responder(sock, jid, m,
      `🎯 *${nome}* acertou! O número era *${j.alvo}*.\n` +
      `O grupo precisou de *${j.tentativas}* palpite(s).\n\n+${pts} pontos (total: ${total})`)
    return mostrarRanking(sock, jid, 'numero')
  }
  if (n < j.alvo) j.min = Math.max(j.min, n + 1)
  else j.max = Math.min(j.max, n - 1)
  return responder(sock, jid, m, `${n < j.alvo ? '⬆️ É *maior* que' : '⬇️ É *menor* que'} *${n}*\n🔎 Está entre *${j.min}* e *${j.max}*`)
}

// ---------- BANDEIRA ----------
const TEMPO_BANDEIRA = 40 // segundos (na metade do tempo sai uma dica e o acerto passa a valer menos)
const nomePais = (t) => normalizar(t).replace(/[-.]/g, ' ').replace(/^(o|a|os|as)\s+/, '').replace(/\s+/g, ' ').trim()
const NOMES_PAISES = new Set(BANDEIRAS.flatMap((x) => [x.pais, ...x.outros].map(nomePais)))

async function iniciarBandeira(sock, jid) {
  const alvo = sortearDe(jid, 'bandeira', BANDEIRAS)
  const j = { tipo: 'bandeira', ...alvo, aceitos: new Set([alvo.pais, ...alvo.outros].map(nomePais)), dica: false }
  j.aviso = setTimeout(async () => {
    if (jogos.get(jid) !== j) return
    j.dica = true
    const letras = soLetras(j.pais).length
    await enviar(sock, jid, `💡 *Dica:* fica na *${j.continente}*, começa com *${j.pais[0].toUpperCase()}* e tem *${letras} letras*.\n${j.bandeira}  _agora vale 5 pontos_`).catch(() => {})
  }, (TEMPO_BANDEIRA / 2) * 1000)
  j.timer = setTimeout(async () => {
    if (jogos.get(jid) !== j) return
    clearTimeout(j.aviso)
    jogos.delete(jid)
    await encerrou(sock, jid, `⏰ *Tempo esgotado!* Era a bandeira ${j.bandeira} *${j.pais}*.\nManda *${PREFIXO}bandeira* pra outra!`, 'bandeira')
  }, TEMPO_BANDEIRA * 1000)
  jogos.set(jid, j)
  await enviar(sock, jid, `🚩 *BANDEIRA* — ⏱️ ${TEMPO_BANDEIRA}s\n\nDe qual país é essa bandeira?`)
  await enviar(sock, jid, j.bandeira) // emoji sozinho aparece grandão no WhatsApp
  await enviar(sock, jid, `👉 Mande o *nome do país*. Quem acertar primeiro ganha *10 pontos*!`)
}

async function respostaBandeira(sock, jid, j, texto, usuario, nome, m) {
  const t = nomePais(texto)
  if (!j.aceitos.has(t)) {
    if (NOMES_PAISES.has(t)) reagir(sock, jid, m, '❌') // só reage quando é um chute de país (não atrapalha a conversa)
    return
  }
  clearTimeout(j.timer)
  clearTimeout(j.aviso)
  jogos.delete(jid)
  const pts = j.dica ? 5 : 10
  const total = darPontos(jid, 'bandeira', usuario, nome, pts)
  await responder(sock, jid, m, `🎉 *${nome}* acertou! ${j.bandeira} é *${j.pais}*!\n\n+${pts} pontos (total: ${total})`)
  return mostrarRanking(sock, jid, 'bandeira')
}

// ---------- VERDADE OU DESAFIO (rodadas) ----------
// !vd sorteia alguém → a pessoa escolhe (verdade/desafio, com ou sem !) → cumpre → o bot sorteia o próximo
const vdRodadas = new Map() // jid -> { alvo, nums, etapa: 'escolher' | 'cumprir', ultimos, timer }
const VD_TEMPO_ESCOLHER = 90 // segundos para escolher
const VD_TEMPO_CUMPRIR = 180 // segundos para cumprir
const num = (id = '') => id.split('@')[0].split(':')[0]
const ehAlvoVD = (r, m) => [m.key.participant, m.key.participantAlt].filter(Boolean).some((id) => r.nums.has(num(id)))
export const vdAtivo = (jid) => vdRodadas.has(jid)

function vdTimer(sock, jid, r, segundos, fn) {
  clearTimeout(r.timer)
  r.timer = setTimeout(() => { if (vdRodadas.get(jid) === r) fn().catch(() => {}) }, segundos * 1000)
}

function vdEncerrar(jid) {
  const r = vdRodadas.get(jid)
  if (r) clearTimeout(r.timer)
  vdRodadas.delete(jid)
}

async function vdSortear(sock, jid, ultimos = []) {
  let meta
  try { meta = await sock.groupMetadata(jid) } catch (e) {
    vdEncerrar(jid)
    return enviar(sock, jid, `😕 Não consegui ver os membros do grupo agora. Tenta *${PREFIXO}vd* de novo daqui a pouco.`)
  }
  const meus = [sock.user?.id, sock.user?.lid].filter(Boolean).map(num)
  const lista = meta.participants.filter((p) => ![p.id, p.lid, p.phoneNumber].filter(Boolean).some((i) => meus.includes(num(i))))
  if (!lista.length) { vdEncerrar(jid); return enviar(sock, jid, 'Não encontrei ninguém para sortear 🤔') }
  // evita repetir as últimas pessoas sorteadas
  const novos = lista.filter((p) => !ultimos.includes(num(p.id)))
  const p = sortear(novos.length ? novos : lista)
  const guardar = Math.max(0, Math.min(3, lista.length - 1))
  const r = {
    alvo: p.id,
    nums: new Set([p.id, p.lid, p.phoneNumber].filter(Boolean).map(num)),
    etapa: 'escolher',
    ultimos: guardar ? [...ultimos, num(p.id)].slice(-guardar) : []
  }
  vdEncerrar(jid)
  vdRodadas.set(jid, r)
  vdTimer(sock, jid, r, VD_TEMPO_ESCOLHER, async () => {
    await enviar(sock, jid, `🐔 ${marcar(r.alvo)} amarelou e não escolheu! Sorteando outra pessoa...`, [r.alvo])
    await vdSortear(sock, jid, r.ultimos)
  })
  return enviar(sock, jid,
    `🎯 ${marcar(r.alvo)}, é a sua vez!\n*Verdade ou desafio?*\n\n` +
    `👉 Responda *verdade* ou *desafio* (pode ser só *V* ou *D*)\n` +
    `⏱️ ${VD_TEMPO_ESCOLHER}s pra escolher | *${PREFIXO}pular* passa a vez | *${PREFIXO}parar* encerra`, [r.alvo])
}

async function vdEscolha(sock, jid, r, tipo, nome, m) {
  r.etapa = 'cumprir'
  const ehVerdade = tipo === 'verdade'
  vdTimer(sock, jid, r, VD_TEMPO_CUMPRIR, async () => {
    await enviar(sock, jid, `⏰ Acabou o tempo de ${marcar(r.alvo)}! Bora pro próximo...`, [r.alvo])
    await vdSortear(sock, jid, r.ultimos)
  })
  await sock.sendMessage(jid, {
    text: `${ehVerdade ? '🗣️ *VERDADE*' : '🔥 *DESAFIO*'} para ${marcar(r.alvo)}:\n${sortearDe(jid, ehVerdade ? 'verdade' : 'desafio', ehVerdade ? VERDADES : DESAFIOS)}\n\n` +
      `✍️ ${ehVerdade ? 'Responda' : 'Cumpra e mande a prova'} aqui no grupo — aí eu chamo o próximo!`,
    mentions: [r.alvo]
  }, { quoted: m })
}

async function vdCumpriu(sock, jid, r, m) {
  clearTimeout(r.timer)
  r.etapa = 'feito'
  await reagir(sock, jid, m, '👏')
  await enviar(sock, jid, `✅ ${marcar(r.alvo)} cumpriu! 👏\n\n🎲 Sorteando o próximo...`, [r.alvo])
  await new Promise((ok) => setTimeout(ok, 2500))
  if (vdRodadas.get(jid) === r) await vdSortear(sock, jid, r.ultimos)
}

// mensagens sem texto (figurinha, foto, áudio...) também contam como resposta no verdade ou desafio
export async function tratarSemTexto(sock, m) {
  const jid = m.key.remoteJid
  const r = vdRodadas.get(jid)
  if (r?.etapa === 'cumprir' && ehAlvoVD(r, m)) return vdCumpriu(sock, jid, r, m)
}

// ---------- SORTEIO ----------
async function sortearMembro(sock, jid) {
  const membros = await membrosDoGrupo(sock, jid)
  return membros.length ? sortear(membros) : null
}

// ---------- RANKING ----------
function linhasRanking(lista) {
  const medalhas = ['🥇', '🥈', '🥉']
  return lista.map((u, i) => `${medalhas[i] || `${i + 1}.`} ${u.nome} — ${u.pontos} pts`).join('\n')
}

async function mostrarRanking(sock, jid, jogo) {
  const doGrupo = ranking[jid] || {}
  if (jogo) {
    const r = Object.values(doGrupo[jogo] || {}).sort((a, b) => b.pontos - a.pontos).slice(0, 10)
    if (await checarCampeonato(sock, jid)) return
    const c = camp(jid)
    const extra = c ? `\n\n🏁 *Campeonato* (meta ${c.meta}):\n${placarCampeonato(c, 3)}` : ''
    if (!r.length) return enviar(sock, jid, `🏆 Ninguém pontuou na *${jogo}* ainda.${extra}`)
    return enviar(sock, jid, `🏆 *RANKING ${JOGOS_COM_PONTOS[jogo]}*\n\n${linhasRanking(r)}${extra}`)
  }
  const blocos = Object.keys(JOGOS_COM_PONTOS)
    .map((j) => {
      const r = Object.values(doGrupo[j] || {}).sort((a, b) => b.pontos - a.pontos).slice(0, 5)
      return r.length ? `*${JOGOS_COM_PONTOS[j]}*\n${linhasRanking(r)}` : null
    })
    .filter(Boolean)
  if (!blocos.length) return enviar(sock, jid, `🏆 Ninguém pontuou ainda. Manda *${PREFIXO}quiz* ou *${PREFIXO}forca*!`)
  const geral = rankingGeral(jid).slice(0, 5)
  return enviar(sock, jid, `🏆 *RANKINGS DO GRUPO*\n\n*⭐ GERAL (todos os jogos)*\n${linhasRanking(geral)}\n\n${blocos.join('\n\n')}\n\n_Ver um só: ${PREFIXO}ranking geral / forca / quiz / adedonha / embaralhada / numero / bandeira_`)
}

async function zerarRanking(sock, jid, usuario, jogo) {
  if (!(await ehAdmin(sock, jid, usuario))) return enviar(sock, jid, '⚠️ Só admins podem zerar o ranking.')
  if (jogo && !JOGOS_COM_PONTOS[jogo]) return enviar(sock, jid, `Use *${PREFIXO}zerar* (tudo) ou *${PREFIXO}zerar forca / quiz / adedonha / embaralhada / numero / bandeira*`)
  ranking[jid] ??= {}
  if (jogo) delete ranking[jid][jogo]
  else ranking[jid] = { _campeonato: ranking[jid]._campeonato, ultimoCampeao: ranking[jid].ultimoCampeao }
  salvarRanking()
  return enviar(sock, jid, jogo ? `🧹 Ranking da *${jogo}* zerado!` : '🧹 Todos os rankings do grupo foram zerados!')
}

// ---------- roteador principal ----------
export async function tratarMensagem(sock, m, texto) {
  const jid = m.key.remoteJid
  const usuario = m.key.participant || m.key.participantAlt || jid
  const nome = m.pushName || marcar(usuario)
  const jogo = jogos.get(jid)

  // respostas sem prefixo durante jogos
  if (!texto.startsWith(PREFIXO)) {
    const t = normalizar(texto)
    const vd = vdRodadas.get(jid)
    if (vd && ehAlvoVD(vd, m)) {
      if (vd.etapa === 'escolher') {
        const tipo = /^(verdade|verdad)$/.test(t) || (t === 'v' && !jogo) ? 'verdade'
          : /^desafio$/.test(t) || (t === 'd' && !jogo) ? 'desafio' : null
        if (tipo) return vdEscolha(sock, jid, vd, tipo, nome, m)
      } else if (vd.etapa === 'cumprir') {
        await vdCumpriu(sock, jid, vd, m)
        if (!jogo) return
      }
    }
    if (jogo?.tipo === 'forca' && /^[a-z]$/.test(t)) return letraForca(sock, jid, jogo, t, usuario, nome, m)
    if (jogo?.tipo === 'forca' && pareceChuteForca(jogo, texto)) return chuteForca(sock, jid, jogo, texto.trim(), usuario, nome, m)
    if (jogo?.tipo === 'quiz' && /^[a-d]$/.test(t)) return respostaQuiz(sock, jid, jogo, t, usuario, nome, m)
    if (jogo?.tipo === 'embaralhada' && /^[\p{L}\s-]+$/u.test(texto.trim()) && soLetras(texto).length === soLetras(jogo.palavra).length) return respostaEmbaralhada(sock, jid, jogo, texto, usuario, nome, m)
    if (jogo?.tipo === 'bandeira' && texto.length <= 40) return respostaBandeira(sock, jid, jogo, texto, usuario, nome, m)
    if (jogo?.tipo === 'numero' && /^\d{1,3}$/.test(texto.trim())) return palpiteNumero(sock, jid, jogo, parseInt(texto.trim(), 10), usuario, nome, m)
    return
  }

  const [cmdBruto, ...resto] = texto.slice(PREFIXO.length).trim().split(/\s+/)
  const cmd = normalizar(cmdBruto || '')
  const args = resto.join(' ')

  const ocupado = () => enviar(sock, jid, `⚠️ Já tem um jogo de *${jogo.tipo}* rolando! Termine ou mande *${PREFIXO}parar*.`)

  switch (cmd) {
    case 'menu':
    case 'ajuda':
    case 'help':
      return enviar(sock, jid, MENU + statusPlano(jid) + rodapeReserva())

    case 'forca':
      if (jogo) return ocupado()
      return iniciarForca(sock, jid)

    case 'chute':
      if (jogo?.tipo !== 'forca') return enviar(sock, jid, `Não tem forca rolando. Manda *${PREFIXO}forca*!`)
      if (!args) return enviar(sock, jid, `Use: *${PREFIXO}chute palavra*`)
      return chuteForca(sock, jid, jogo, args, usuario, nome, m)

    case 'quiz':
      if (jogo) return ocupado()
      return iniciarQuiz(sock, jid)

    case 'embaralhada':
    case 'embaralha':
      if (jogo) return ocupado()
      return iniciarEmbaralhada(sock, jid)

    case 'bandeira':
    case 'bandeiras':
      if (jogo) return ocupado()
      return iniciarBandeira(sock, jid)

    case 'numero':
    case 'adivinha':
      if (jogo) return ocupado()
      return iniciarNumero(sock, jid)

    case 'adedonha':
    case 'stop':
      if (cmd === 'stop' && jogo?.tipo === 'adedonha') {
        if (!jogo.respostas.has(usuario)) return enviar(sock, jid, `Só pode dar *${PREFIXO}stop* quem já mandou as respostas! 😉`)
        return finalizarAdedonha(sock, jid, jogo)
      }
      if (cmd === 'stop') return enviar(sock, jid, `Não tem adedonha rolando. Manda *${PREFIXO}adedonha*!`)
      if (jogo) return ocupado()
      return iniciarAdedonha(sock, jid)

    case 'r':
      if (jogo?.tipo !== 'adedonha') return
      return respostaAdedonha(sock, jid, jogo, args, usuario, nome, m)

    case 'eununca':
      return enviar(sock, jid, `🍻 *${sortearDe(jid, 'eununca', EU_NUNCA)}*\n\nQuem já fez, manda um 🙋`)

    case 'vd': {
      const r = vdRodadas.get(jid)
      if (r) return enviar(sock, jid, `🎯 O verdade ou desafio já está rolando — é a vez de ${marcar(r.alvo)}!\n*${PREFIXO}pular* passa a vez | *${PREFIXO}parar* encerra`, [r.alvo])
      return vdSortear(sock, jid)
    }

    case 'pular':
    case 'proximo': {
      const r = vdRodadas.get(jid)
      if (!r) return enviar(sock, jid, `Não tem verdade ou desafio rolando. Manda *${PREFIXO}vd*!`)
      await enviar(sock, jid, `⏭️ Pulando ${marcar(r.alvo)}...`, [r.alvo])
      return vdSortear(sock, jid, r.ultimos)
    }

    case 'verdade':
    case 'desafio': {
      const r = vdRodadas.get(jid)
      if (r) {
        if (!ehAlvoVD(r, m)) return enviar(sock, jid, `⏳ Calma! Agora é a vez de ${marcar(r.alvo)}.`, [r.alvo])
        if (r.etapa === 'escolher') return vdEscolha(sock, jid, r, cmd, nome, m)
        return reagir(sock, jid, m, '⏳')
      }
      // fora da rodada: pergunta avulsa, como antes
      return responder(sock, jid, m, cmd === 'verdade'
        ? `🗣️ *VERDADE* para ${nome}:\n${sortearDe(jid, 'verdade', VERDADES)}`
        : `🔥 *DESAFIO* para ${nome}:\n${sortearDe(jid, 'desafio', DESAFIOS)}`)
    }

    case 'sorteio': {
      const alvo = await sortearMembro(sock, jid)
      if (!alvo) return enviar(sock, jid, 'Não encontrei ninguém para sortear 🤔')
      const premio = args ? ` e ganhou *${args}*` : ''
      return enviar(sock, jid, `🎁 Rufem os tambores... 🥁\n\n${marcar(alvo)} foi sorteado(a)${premio}! 🎉`, [alvo])
    }

    case 'ranking':
    case 'placar': {
      const j = normalizar(args)
      if (j === 'geral') {
        const g = rankingGeral(jid).slice(0, 10)
        if (!g.length) return enviar(sock, jid, `🏆 Ninguém pontuou ainda. Manda *${PREFIXO}quiz* ou *${PREFIXO}forca*!`)
        return enviar(sock, jid, `⭐ *RANKING GERAL* (todos os jogos)\n\n${linhasRanking(g)}`)
      }
      if (j && !JOGOS_COM_PONTOS[j]) return enviar(sock, jid, `Use *${PREFIXO}ranking* ou *${PREFIXO}ranking forca / quiz / adedonha / embaralhada / numero / bandeira*`)
      return mostrarRanking(sock, jid, j || undefined)
    }

    case 'campeonato':
    case 'camp':
    case 'corrida':
      return comandoCampeonato(sock, jid, usuario, args)

    case 'zerar':
      return zerarRanking(sock, jid, usuario, normalizar(args) || undefined)

    case 'parar':
      if (!jogo && vdRodadas.has(jid)) {
        vdEncerrar(jid)
        return enviar(sock, jid, `⛔ Verdade ou desafio encerrado. Pra começar de novo: *${PREFIXO}vd*`)
      }
      if (!jogo) return enviar(sock, jid, 'Não tem nenhum jogo rolando agora.')
      clearTimeout(jogo.timer)
      clearTimeout(jogo.aviso)
      jogos.delete(jid)
      await enviar(sock, jid, `⛔ Jogo de *${jogo.tipo}* encerrado.` +
        (jogo.tipo === 'forca' ? ` A palavra era *${jogo.palavra.toUpperCase()}*.` : ''))
      return checarCampeonato(sock, jid)
  }
}
