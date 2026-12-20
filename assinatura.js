// Assinaturas: Pix via Mercado Pago, códigos de ativação, limites do modo grátis e comandos do dono
import fs from 'fs'
import crypto from 'crypto'
import {
  PREFIXO, NUMERO_DO_DONO, PRECO_ASSINATURA, DIAS_ASSINATURA, NOME_DO_PRODUTO,
  LIMITE_GRATIS_JOGOS, LIMITE_GRATIS_FIGURINHAS, DIAS_TESTE_INDICADO, DIAS_BONUS_INDICACAO
} from './config.js'
import {
  db, salvar, grupoAtivo, expiraEm, ativarGrupo, formatarData,
  gerarCodigo, usarCodigo, codigosLivres, consumir, restantesHoje,
  codigoIndicacao, registrarIndicacao, recompensarIndicacao, estatisticasIndicacao, totalIndicacoes
} from './licencas.js'
import { jogoAtivo } from './jogos.js'
import { comandoDonoReserva, rodapeReserva, grupoConhecido, registrarGrupo, listaGrupos } from './reserva.js'

export function registrarErro(onde, e) {
  const linha = `${new Date().toLocaleString('pt-BR')} - ${onde}: ${e?.message || e}\n`
  console.error(linha.trim())
  try { fs.appendFileSync('erros.log', linha) } catch {}
}

const numero = (id = '') => id.split('@')[0].split(':')[0]
const enviar = (sock, jid, text, extra) => sock.sendMessage(jid, { text, ...extra })
const preco = PRECO_ASSINATURA.toFixed(2).replace('.', ',')
const linkDono = `wa.me/${NUMERO_DO_DONO}`
const VITALICIO = 36500 // ~100 anos
const validade = (expira) => expira - Date.now() > 50 * 365 * 24 * 3600000 ? '*para sempre (vitalício ♾️)*' : `até *${formatarData(expira)}*`

export function ehDono(m) {
  const k = m.key
  return [k.remoteJid, k.remoteJidAlt, k.participant, k.participantAlt]
    .filter(Boolean)
    .some((id) => numero(id) === NUMERO_DO_DONO)
}

// ---------- Mercado Pago ----------
function lerCredenciais() {
  try {
    const linhas = fs.readFileSync('./mercadopago-token.txt', 'utf8').split(/\r?\n/).map((l) => l.trim())
    const token = linhas[0]
    const email = linhas[1]
    if (!/^(APP_USR|TEST)-/.test(token || '')) return null
    return { token, email: /@/.test(email || '') ? email : null }
  } catch { return null }
}

function dataComFuso(ts) {
  // formato exigido pelo Mercado Pago: 2026-12-02T21:30:00.000-03:00
  const d = new Date(ts)
  const off = -d.getTimezoneOffset()
  const sinal = off >= 0 ? '+' : '-'
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0')
  const local = new Date(ts + off * 60000).toISOString().slice(0, 23)
  return `${local}${sinal}${pad(off / 60)}:${pad(off % 60)}`
}

async function mp(caminho, opcoes = {}) {
  const cred = lerCredenciais()
  const resp = await fetch(`https://api.mercadopago.com${caminho}`, {
    ...opcoes,
    headers: {
      Authorization: `Bearer ${cred.token}`,
      'Content-Type': 'application/json',
      ...(opcoes.headers || {})
    }
  })
  const corpo = await resp.json().catch(() => ({}))
  if (!resp.ok) throw new Error(`Mercado Pago ${resp.status}: ${corpo.message || JSON.stringify(corpo).slice(0, 200)}`)
  return corpo
}

async function criarPix(jid, nomeGrupo, extra = {}) {
  const cred = lerCredenciais()
  const expira = Date.now() + 30 * 60000
  const pagamento = await mp('/v1/payments', {
    method: 'POST',
    headers: { 'X-Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({
      transaction_amount: PRECO_ASSINATURA,
      description: `${NOME_DO_PRODUTO} - ${DIAS_ASSINATURA} dias - ${nomeGrupo}`.slice(0, 250),
      payment_method_id: 'pix',
      payer: { email: cred.email || 'cliente@email.com' },
      external_reference: jid,
      date_of_expiration: dataComFuso(expira)
    })
  })
  const t = pagamento.point_of_interaction?.transaction_data || {}
  db().pagamentos[pagamento.id] = {
    jid, nomeGrupo, status: pagamento.status, criado: Date.now(), expira,
    valor: PRECO_ASSINATURA, copiaECola: t.qr_code, qrBase64: t.qr_code_base64, ...extra
  }
  salvar()
  return db().pagamentos[pagamento.id]
}

async function mandarPix(sock, jid, p) {
  const legenda =
    `💎 *Assinatura ${NOME_DO_PRODUTO}* — R$ ${preco} / ${DIAS_ASSINATURA} dias\n\n` +
    `1️⃣ Abra o app do seu banco > Pix > *Pagar com QR Code* (ou *Pix Copia e Cola*)\n` +
    `2️⃣ Pague o QR Code acima ou copie o código da próxima mensagem\n` +
    (p.privado
      ? `3️⃣ Assim que o Pix cair, eu te mando *aqui* o código de ativação para usar no seu grupo ✅\n\n`
      : `3️⃣ Assim que o Pix cair, eu libero o grupo sozinho ✅\n\n`) +
    `⏳ Esse Pix vale até *${new Date(p.expira).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}*.`
  if (p.qrBase64) {
    await sock.sendMessage(jid, { image: Buffer.from(p.qrBase64, 'base64'), caption: legenda })
  } else {
    await enviar(sock, jid, legenda)
  }
  if (p.copiaECola) await enviar(sock, jid, p.copiaECola)
}

// ---------- verificação dos pagamentos e vencimentos ----------
let sockAtual = null
let rodando = false

async function verificarPagamentos() {
  const cred = lerCredenciais()
  if (!cred || !sockAtual) return
  for (const [id, p] of Object.entries(db().pagamentos)) {
    if (p.status !== 'pending') continue
    if (Date.now() > p.expira + 10 * 60000) { p.status = 'expirado'; salvar(); continue }
    try {
      const atual = await mp(`/v1/payments/${id}`)
      if (atual.status === p.status) continue
      p.status = atual.status
      salvar()
      if (atual.status === 'approved' && p.privado) {
        p.aprovadoEm = Date.now()
        p.codigo = gerarCodigo(DIAS_ASSINATURA)
        salvar()
        await enviar(sockAtual, p.jid,
          `✅ *Pagamento confirmado!* Obrigado 💚\n\n` +
          `🎟️ Seu código de ativação: *${p.codigo}*\n\n` +
          `*Como ativar:*\n` +
          `1️⃣ Salve este número e me adicione no seu grupo\n` +
          `2️⃣ Lá no grupo, mande a mensagem abaixo 👇\n\n` +
          `Pronto: o grupo fica *Premium por ${DIAS_ASSINATURA} dias* 💎 (tudo ilimitado + 🔊 figurinha com som)\n` +
          `_Perdeu o código? Mande *código* aqui._`)
        await enviar(sockAtual, p.jid, `${PREFIXO}ativar ${p.codigo}`)
        await enviar(sockAtual, `${NUMERO_DO_DONO}@s.whatsapp.net`,
          `💰 *Nova venda pelo privado!* R$ ${preco} — ${p.nomeGrupo}\nCódigo entregue: ${p.codigo}`).catch(() => {})
        continue
      }
      if (atual.status === 'approved') {
        p.aprovadoEm = Date.now()
        const expira = ativarGrupo(p.jid, DIAS_ASSINATURA, `pix:${id}`)
        salvar()
        await enviar(sockAtual, p.jid,
          `✅ *Pagamento confirmado!* Obrigado 💚\n\n` +
          `O grupo agora tem *tudo liberado e ilimitado* até *${formatarData(expira)}*.\n` +
          `Manda *${PREFIXO}menu* pra ver tudo que dá pra fazer 🎲`)
        const rec = recompensarIndicacao(p.jid, DIAS_BONUS_INDICACAO)
        if (rec) {
          await enviar(sockAtual, rec.jid,
            `🎁 *Indicação premiada!* Um grupo que vocês indicaram acabou de assinar o ${NOME_DO_PRODUTO}.\n\n` +
            `+${DIAS_BONUS_INDICACAO} dias de premium para este grupo — agora ${validade(rec.expira)} 💎\n` +
            `Já são *${rec.ganhos}* indicação(ões) premiada(s). Manda *${PREFIXO}indicar* e continue indicando!`).catch(() => {})
        }
        await enviar(sockAtual, `${NUMERO_DO_DONO}@s.whatsapp.net`,
          `💰 *Nova venda!* R$ ${preco} — grupo *${p.nomeGrupo}*\nVálido até ${formatarData(expira)}`).catch(() => {})
      }
    } catch (e) {
      registrarErro(`Erro ao consultar pagamento ${id}`, e)
    }
  }
}

async function verificarVencimentos() {
  if (!sockAtual) return
  const agora = Date.now()
  for (const [jid, g] of Object.entries(db().grupos)) {
    const falta = g.expira - agora
    try {
      if (falta > 0 && falta < 3 * 24 * 3600000 && !g.avisoVencendo) {
        g.avisoVencendo = true
        salvar()
        await enviar(sockAtual, jid,
          `⏰ A assinatura deste grupo vence em *${formatarData(g.expira)}*.\n` +
          `Para renovar por mais ${DIAS_ASSINATURA} dias (R$ ${preco}), manda *${PREFIXO}assinar* 💎`)
      } else if (falta <= 0 && g.expira > 0 && !g.avisoVencido) {
        g.avisoVencido = true
        salvar()
        await enviar(sockAtual, jid,
          `😢 A assinatura deste grupo venceu. O bot voltou para o *modo grátis* ` +
          `(${LIMITE_GRATIS_JOGOS} jogos e ${LIMITE_GRATIS_FIGURINHAS} figurinhas por dia).\n` +
          `Para liberar tudo de novo: *${PREFIXO}assinar* 💎`)
      }
    } catch (e) {
      console.error('Erro ao avisar vencimento', jid, e.message)
    }
  }
}

export function iniciarAssinaturas(sock) {
  sockAtual = sock
  if (rodando) return
  rodando = true
  setInterval(() => verificarPagamentos().catch(() => {}), 20000)
  setInterval(() => verificarVencimentos().catch(() => {}), 30 * 60000)
  setTimeout(() => verificarVencimentos().catch(() => {}), 60000)
  setInterval(() => checarRespostasPendentes().catch(() => {}), 15000)
}

// ---------- resposta automática no privado (quem chega pelo anúncio / "Chama no Zap") ----------
// Responde uma vez a cada RESPOSTA_PRIVADO_DIAS por pessoa e avisa o dono do novo interessado.
const RESPOSTA_PRIVADO_DIAS = 30 // só repete a explicação se a pessoa sumir por 30 dias (evita parecer spam)
const ARQ_INTERESSADOS = './interessados.json'
let interessados = {}
try { interessados = JSON.parse(fs.readFileSync(ARQ_INTERESSADOS, 'utf8')) } catch { interessados = {} }
const salvarInteressados = () => { try { fs.writeFileSync(ARQ_INTERESSADOS, JSON.stringify(interessados, null, 2)) } catch {} }

const textoBoasVindasPrivado = () => `👋 Oi! Eu sou o *${NOME_DO_PRODUTO}* 🤖⚡, o bot que anima o seu grupo de WhatsApp!

🎮 Forca, quiz, bandeira, adedonha, verdade ou desafio, ranking, campeonato e figurinhas na hora.
🔊 *Novidade:* figurinha COM SOM, o vídeo vira figurinha que toca o áudio!

*Como começar (é grátis):*
1️⃣ Salve este número
2️⃣ Me adicione no seu grupo
3️⃣ Mande *${PREFIXO}menu* lá no grupo

🆓 No modo grátis já dá pra jogar todo dia (${LIMITE_GRATIS_JOGOS} jogos e ${LIMITE_GRATIS_FIGURINHAS} figurinhas por dia)
💎 Premium ilimitado + figurinha com som por *R$ ${PRECO_ASSINATURA.toFixed(2).replace('.', ',')}/mês*

${PALAVRAS_CHAVE}`

const PALAVRAS_CHAVE = `📋 *Me mande uma destas palavras aqui:*
• *menu* — tudo o que eu faço
• *assinar* — gerar o Pix do Premium
• *código* — rever seu código de ativação
• *dono* — falar com uma pessoa`

const menuPrivado = () => `⚡ *ZIPZAP* 🎲 — o bot que anima o seu grupo

🎮 *Jogos:* forca, quiz, bandeira, adedonha, palavra embaralhada, adivinhe o número, "eu nunca" e verdade ou desafio em rodadas
🏆 *Ranking* de cada jogo e *campeonato*: quem bater a meta primeiro vence
🖼️ *Figurinhas na hora:* foto ou vídeo vira figurinha
🔊 *Figurinha COM SOM* _(Premium)_: o vídeo vira figurinha que toca o áudio
🛠️ *Para admins* _(Premium)_: marcar todos, lembretes, anti-link e boas-vindas

*Como colocar no seu grupo:*
1️⃣ Salve este número
2️⃣ Me adicione no grupo como qualquer contato
3️⃣ Mande *${PREFIXO}menu* lá no grupo

🆓 *Grátis:* ${LIMITE_GRATIS_JOGOS} jogos e ${LIMITE_GRATIS_FIGURINHAS} figurinhas por dia
💎 *Premium:* tudo ilimitado + figurinha com som por *R$ ${PRECO_ASSINATURA.toFixed(2).replace('.', ',')}/mês* (Pix)
   ↳ Pode assinar *aqui* (mande *assinar*) ou lá no grupo (*${PREFIXO}assinar*)

${PALAVRAS_CHAVE}`

const semAcento = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
function palavraChave(texto) {
  const t = semAcento(texto).replace(new RegExp('^\\' + PREFIXO), '').replace(/[!?.,]/g, ' ').trim()
  if (!t || t.split(/\s+/).length > 4) return null // frases longas não são comando
  if (/^(menu|ajuda|comandos|opcoes|funcoes|como funciona)$/.test(t)) return 'menu'
  if (/^(quero )?(assinar|assinatura|pix|premium|comprar|pagar)( premium)?$/.test(t)) return 'assinar'
  if (/^(meu |o )?(codigo|codigos|cod)$/.test(t)) return 'codigo'
  if (/^(falar com o |falar com |o )?(dono|atendente|humano|suporte|pessoa)$/.test(t)) return 'dono'
  return null
}

async function respostaPalavraChave(sock, m, jid, chave, nome) {
  if (chave === 'menu') return enviar(sock, jid, menuPrivado())
  if (chave === 'dono') {
    await enviar(sock, jid, `🙋 Pode falar direto com o dono do ${NOME_DO_PRODUTO}: ${linkDono}\nJá avisei ele que você quer conversar 😉`)
    return enviar(sock, `${NUMERO_DO_DONO}@s.whatsapp.net`, `🙋 *${nome}* pediu para falar com você no privado do bot.`).catch(() => {})
  }
  if (chave === 'codigo') {
    const meus = Object.values(db().pagamentos).filter((p) => p.privado && p.jid === jid && p.codigo)
    if (!meus.length) {
      return enviar(sock, jid, `🔎 Não achei nenhum código pago por este número.\nPara comprar, mande *assinar*. Se você já pagou e o código não chegou, mande *dono*.`)
    }
    const linhas = meus.map((p) => {
      const c = db().codigos[p.codigo]
      return `🎟️ *${p.codigo}* — ${c?.usadoPor ? '✅ já ativado' : '⏳ ainda não usado'}`
    }).join('\n')
    return enviar(sock, jid, `${linhas}\n\nPara ativar: me adicione no grupo e mande lá *${PREFIXO}ativar CODIGO*`)
  }
  if (chave === 'assinar') {
    if (!lerCredenciais()) return enviar(sock, jid, `💎 Para assinar o Premium (R$ ${preco}/mês), fale com o dono do bot: ${linkDono}`)
    const pendente = Object.values(db().pagamentos).find((p) => p.privado && p.jid === jid && p.status === 'pending' && p.expira > Date.now() + 2 * 60000)
    try {
      const p = pendente || await criarPix(jid, `pedido no privado (${nome})`, { privado: true })
      await mandarPix(sock, jid, p)
    } catch (e) {
      registrarErro('Erro ao criar Pix no privado', e)
      await enviar(sock, jid, `😕 Não consegui gerar o Pix agora. Tente de novo em alguns minutos ou mande *dono*.`)
    }
  }
}

async function repassarAoDono(sock, m, chave, nome, pedido) {
  const dono = `${NUMERO_DO_DONO}@s.whatsapp.net`
  const msg = m.message || {}
  const texto = msg.conversation || msg.extendedTextMessage?.text || ''
  const tipo = msg.audioMessage ? '🎤 áudio' : msg.imageMessage ? '📷 foto' : msg.videoMessage ? '🎬 vídeo' : msg.stickerMessage ? '🖼️ figurinha' : msg.documentMessage ? '📄 arquivo' : ''
  const legenda = msg.imageMessage?.caption || msg.videoMessage?.caption || ''
  try {
    await enviar(sock, dono,
      `💬 *${nome}* (${chave}) mandou${tipo ? ` ${tipo}` : ''}:\n` +
      (texto || legenda ? `"${(texto || legenda).slice(0, 1000)}"\n` : '') +
      (pedido ? `_(já respondi sozinho: ${pedido})_\n` : '') +
      `\nPara responder: *${PREFIXO}responder ${chave} sua mensagem*`)
    if (tipo) await sock.sendMessage(dono, { forward: m }).catch(() => {})
  } catch {}
}

export async function tratarPrivado(sock, m) {
  const jid = m.key.remoteJid
  if (!jid || jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return
  if (ehDono(m)) return
  const tiposValidos = ['conversation', 'extendedTextMessage', 'audioMessage', 'imageMessage', 'videoMessage', 'stickerMessage', 'documentMessage']
  if (!Object.keys(m.message || {}).some((k) => tiposValidos.includes(k))) return // ignora reações, avisos do sistema etc.
  const msgTexto = m.message.conversation || m.message.extendedTextMessage?.text || ''
  const pedido = palavraChave(msgTexto)
  let chave = numero(m.key.remoteJidAlt || jid)
  const agora = Date.now()
  // a mesma pessoa pode chegar ora pelo número, ora pelo @lid: procura pelos dois
  const chaveExistente = interessados[chave] ? chave : Object.keys(interessados).find((k) => interessados[k].jid === jid)
  if (chaveExistente && chaveExistente !== chave) chave = chaveExistente
  const reg = interessados[chave]
  const jaRespondido = reg && agora - reg.ultimaResposta < RESPOSTA_PRIVADO_DIAS * 86400000
  if (pedido || jaRespondido) {
    // repassa ao dono toda mensagem de quem já está conversando, para ele poder responder com !responder
    await repassarAoDono(sock, m, chave, reg?.nome || m.pushName || 'Cliente', pedido)
    if (pedido) return respostaPalavraChave(sock, m, jid, pedido, m.pushName || 'Cliente')
    return
  }
  const nome = m.pushName || 'Sem nome'
  interessados[chave] = { nome, jid, primeiroContato: reg?.primeiroContato || agora, ultimaResposta: agora, vezes: (reg?.vezes || 0) + 1 }
  salvarInteressados()
  await enviar(sock, jid, textoBoasVindasPrivado())
  // avisa o dono
  const tel = numero(m.key.remoteJidAlt || '') || (jid.endsWith('@s.whatsapp.net') ? numero(jid) : '')
  const msg = m.message || {}
  const disse = (msg.conversation || msg.extendedTextMessage?.text || (msg.audioMessage ? '[áudio]' : msg.imageMessage ? '[foto]' : '[mensagem]')).slice(0, 200)
  await enviar(sock, `${NUMERO_DO_DONO}@s.whatsapp.net`,
    `📩 *Novo interessado no ${NOME_DO_PRODUTO}!*\n\n👤 ${nome}${tel ? `\n📱 wa.me/${tel}` : ''}\n💬 "${disse}"\n\n_Já mandei a explicação automática pra ele._\nPara responder: *${PREFIXO}responder ${chave} sua mensagem*` +
    (reg ? `\n_(já tinha falado antes — ${reg.vezes}ª vez)_` : '')).catch(() => {})
}

// ---------- o dono responde um cliente pelo número do bot ----------
// !responder 5544988220074 texto  (no privado do bot, do número do dono)
// ou o arquivo responder-pendente.json: [{ "para": "5544988220074", "texto": "...", "enviado": false }]
const ASSINATURA_DONO = 'Ygor'
async function acharCliente(sock, alvo) {
  const d = String(alvo).replace(/\D/g, '')
  if (d.length < 8) return null
  // primeiro procura entre quem já mandou mensagem (com ou sem o 9 do celular)
  const fim = d.slice(-8)
  const chave = Object.keys(interessados).find((k) => k === d || k.slice(-8) === fim)
  if (chave) return { jid: interessados[chave].jid || `${chave}@s.whatsapp.net`, nome: interessados[chave].nome }
  try {
    const [r] = await sock.onWhatsApp(d)
    if (r?.exists) return { jid: r.jid, nome: null }
  } catch {}
  return null
}
async function responderCliente(sock, alvo, texto) {
  const c = await acharCliente(sock, alvo)
  if (!c) return { ok: false }
  await enviar(sock, c.jid, `${texto}\n\n— *${ASSINATURA_DONO}*, do ${NOME_DO_PRODUTO}`)
  return { ok: true, nome: c.nome }
}
const ARQ_RESPOSTAS = './responder-pendente.json'
async function checarRespostasPendentes() {
  if (!sockAtual) return
  let lista
  try { lista = JSON.parse(fs.readFileSync(ARQ_RESPOSTAS, 'utf8')) } catch { return }
  const pendentes = lista.filter((r) => !r.enviado)
  if (!pendentes.length) return
  for (const r of pendentes) { r.enviado = true; r.em = Date.now() }
  fs.writeFileSync(ARQ_RESPOSTAS, JSON.stringify(lista, null, 2))
  for (const r of pendentes) {
    let res = { ok: false }
    try { res = await responderCliente(sockAtual, r.para, r.texto) } catch (e) { registrarErro('Erro ao responder cliente', e) }
    r.resultado = res.ok ? 'enviado' : 'numero nao encontrado'
    await enviar(sockAtual, `${NUMERO_DO_DONO}@s.whatsapp.net`,
      res.ok ? `✅ Respondi ${res.nome || r.para}:\n\n${r.texto}` : `⚠️ Não achei o WhatsApp ${r.para} para responder.`).catch(() => {})
    await esperarMs(3000)
  }
  fs.writeFileSync(ARQ_RESPOSTAS, JSON.stringify(lista, null, 2))
}
const esperarMs = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------- apresentação quando o bot entra num grupo ----------
// O participante pode vir como texto ou como { id, phoneNumber, lid } — compara tudo com o número e o lid do bot
const ehEu = (sock, p) => {
  const meus = [sock.user?.id, sock.user?.lid, sock.user?.phoneNumber].filter(Boolean).map(numero)
  const dele = (typeof p === 'string' ? [p] : [p?.id, p?.phoneNumber, p?.lid, p?.jid]).filter(Boolean).map(numero)
  return dele.some((n) => meus.includes(n))
}

const apresentadoEm = new Map() // evita mandar duas vezes quando chegam dois avisos juntos
export async function apresentar(sock, jid, nome) {
  if (Date.now() - (apresentadoEm.get(jid) || 0) < 5 * 60000) return
  apresentadoEm.set(jid, Date.now())
  registrarGrupo(jid, nome)
  try {
    await enviarApresentacao(sock, jid)
  } catch (e) {
    registrarErro(`Erro ao se apresentar no grupo ${nome || jid} (o grupo pode estar só para admins)`, e)
  }
}

// bot adicionado num grupo que já existia
export async function tratarEntradaBot(sock, { id: jid, participants, action }) {
  if (action !== 'add') return
  if (!(participants || []).some((p) => ehEu(sock, p))) return
  const meta = await sock.groupMetadata(jid).catch(() => null)
  await apresentar(sock, jid, meta?.subject)
}

// grupo criado já com o bot dentro (o WhatsApp avisa de outro jeito)
export async function tratarGrupoNovo(sock, grupos) {
  for (const g of grupos || []) {
    if (g?.id && !grupoConhecido(g.id)) await apresentar(sock, g.id, g.subject)
  }
}

// plano B: primeira mensagem vinda de um grupo que o bot ainda não conhece
export async function apresentarSeNovo(sock, jid) {
  if (grupoConhecido(jid)) return
  const meta = await sock.groupMetadata(jid).catch(() => null)
  await apresentar(sock, jid, meta?.subject)
}

async function enviarApresentacao(sock, jid) {
  await enviar(sock, jid,
    `🎲 *Oi, galera! Eu sou o ${NOME_DO_PRODUTO}!* 🤖⚡\n` +
    `Jogos, quiz, bandeiras, verdade ou desafio e figurinhas na hora.\n\n` +
    `👉 Manda *${PREFIXO}menu* e bora jogar! (${LIMITE_GRATIS_JOGOS} jogos grátis por dia)\n` +
    `💎 Premium com 🔊 *figurinha COM SOM*: *${PREFIXO}assinar* (R$ ${preco}/mês)\n\n` +
    `💡 Me deixem como *admin* 😉` + rodapeReserva())
}

// ---------- controle de acesso (chamado antes dos jogos/extras) ----------
const CMD_JOGOS = ['forca', 'quiz', 'adedonha', 'embaralhada', 'embaralha', 'numero', 'adivinha', 'bandeira', 'bandeiras']
const CMD_FIGURINHA = ['fig', 'f', 's', 'sticker', 'figurinha']
const CMD_FIGSOM = ['figsom', 'ss', 'som']
const CMD_PREMIUM = ['todos', 'marcar', 'lembrete', 'antilink', 'boasvindas']

const msgPremium = (oque) =>
  `💎 ${oque} é exclusivo do *Premium*.\n` +
  `Libere tudo ilimitado por *R$ ${preco}/mês*: manda *${PREFIXO}assinar*\n` +
  `Tem um código? *${PREFIXO}ativar SEUCODIGO*`

// retorna true se a mensagem já foi tratada (bloqueada ou comando de assinatura)
export async function tratarAssinatura(sock, m, texto) {
  const jid = m.key.remoteJid
  const ehGrupo = jid.endsWith('@g.us')
  if (!texto.startsWith(PREFIXO)) return false
  const [cmdBruto, ...resto] = texto.slice(PREFIXO.length).trim().split(/\s+/)
  const cmd = (cmdBruto || '').toLowerCase()
  const args = resto

  // ----- comandos do dono (no privado do bot ou em grupo) -----
  if (ehDono(m)) {
    const r = await comandoDono(sock, m, cmd, args, ehGrupo)
    if (r) return true
  }
  if (!ehGrupo) return true // no privado, só o dono usa comandos

  switch (cmd) {
    case 'assinar':
    case 'pix':
    case 'premium': {
      if (!lerCredenciais()) {
        await enviar(sock, jid, `💎 Para assinar o Premium (R$ ${preco}/mês), fale com o dono do bot: ${linkDono}`)
        return true
      }
      // reaproveita um Pix pendente ainda válido
      const pendente = Object.values(db().pagamentos).find((p) => p.jid === jid && p.status === 'pending' && p.expira > Date.now() + 2 * 60000)
      try {
        let p = pendente
        if (!p) {
          const meta = await sock.groupMetadata(jid).catch(() => ({ subject: 'grupo' }))
          p = await criarPix(jid, meta.subject)
        }
        await mandarPix(sock, jid, p)
      } catch (e) {
        registrarErro('Erro ao criar Pix', e)
        await enviar(sock, jid, `😕 Não consegui gerar o Pix agora. Tente de novo em alguns minutos ou fale com o dono: ${linkDono}`)
      }
      return true
    }

    case 'ativar': {
      if (!args[0]) {
        await enviar(sock, jid, `Use: *${PREFIXO}ativar SEUCODIGO*`)
        return true
      }
      const r = usarCodigo(args[0], jid)
      await enviar(sock, jid, r.ok
        ? `✅ *Código ativado!* O grupo tem tudo liberado ${validade(r.expira)} 🎉`
        : r.msg)
      return true
    }

    case 'indicar':
    case 'indicacao': {
      const g = codigoIndicacao(jid)
      const st = estatisticasIndicacao(jid)
      await enviar(sock, jid,
        `🎁 *INDIQUE O ${NOME_DO_PRODUTO.toUpperCase()} E GANHE PREMIUM*\n\n` +
        `Código deste grupo: *${g.codigo}*\n\n` +
        `1️⃣ Leve o bot para outro grupo: wa.me/${numero(sock.user?.id)}\n` +
        `2️⃣ Lá, mandem *${PREFIXO}indicado ${g.codigo}* — o grupo ganha *${DIAS_TESTE_INDICADO} dias de premium grátis* pra testar\n` +
        `3️⃣ Quando ele assinar, *este grupo ganha +${DIAS_BONUS_INDICACAO} dias de premium* 💎\n\n` +
        `📊 Indicados: *${st.indicados}* | Já assinaram: *${st.pagaram}*`)
      return true
    }

    case 'indicado': {
      if (!args[0]) {
        await enviar(sock, jid, `Use: *${PREFIXO}indicado CODIGO* (o código vem do grupo que te indicou, com *${PREFIXO}indicar*)`)
        return true
      }
      const r = registrarIndicacao(jid, args[0], DIAS_TESTE_INDICADO)
      if (!r.ok) {
        await enviar(sock, jid, r.msg)
        return true
      }
      await enviar(sock, jid,
        `🎉 *Indicação registrada!* Vocês ganharam *${DIAS_TESTE_INDICADO} dias de premium grátis* — tudo liberado ${validade(r.expira)}.\n\n` +
        `Curtiu? Para continuar depois do teste: *${PREFIXO}assinar* (R$ ${preco}/mês) 💎`)
      await enviar(sock, r.quemIndicou,
        `👀 Um grupo novo entrou com o código de indicação de vocês! Se ele assinar, vocês ganham *+${DIAS_BONUS_INDICACAO} dias de premium* 🎁`).catch(() => {})
      return true
    }

    case 'plano':
    case 'assinatura': {
      if (grupoAtivo(jid)) {
        await enviar(sock, jid, validade(expiraEm(jid)).includes('vitalício')
          ? `💎 *Premium vitalício ♾️* — tudo liberado para sempre!`
          : `💎 *Premium ativo* até *${formatarData(expiraEm(jid))}*.\nPara renovar antes, manda *${PREFIXO}assinar* (o tempo é somado).`)
      } else {
        const r = restantesHoje(jid)
        await enviar(sock, jid,
          `🆓 *Modo grátis*\nRestam hoje: *${r.jogos}* jogos e *${r.figurinhas}* figurinhas.\n\n` +
          `💎 Premium: tudo ilimitado + 🔊 figurinha COM SOM, anti-link, boas-vindas, marcar todos e lembretes — *R$ ${preco}/mês*\n` +
          `Manda *${PREFIXO}assinar* ou *${PREFIXO}ativar SEUCODIGO*\n\n` +
          `🎁 Ganhe premium indicando: *${PREFIXO}indicar*` + rodapeReserva())
      }
      return true
    }
  }

  // ----- limites do modo grátis -----
  if (CMD_FIGSOM.includes(cmd) && !grupoAtivo(jid)) {
    await enviar(sock, jid,
      `🔊 *Figurinha COM SOM* é exclusiva do *Premium*!\n\n` +
      `Transforme qualquer vídeo numa figurinha que *toca o áudio* quando a galera clica, igual às novas figurinhas do WhatsApp 😎\n\n` +
      `💎 Libere essa e todas as funções, sem limite, por *R$ ${preco}/mês*: manda *${PREFIXO}assinar*\n` +
      `Tem um código? *${PREFIXO}ativar SEUCODIGO*`)
    return true
  }
  if (CMD_PREMIUM.includes(cmd) && !grupoAtivo(jid)) {
    await enviar(sock, jid, msgPremium(`O comando *${PREFIXO}${cmd}*`))
    return true
  }
  if (CMD_JOGOS.includes(cmd) && !jogoAtivo(jid)) {
    const r = consumir(jid, 'jogos')
    if (!r.ok) {
      await enviar(sock, jid, `🚫 Acabaram os *${r.limite} jogos grátis* de hoje.\n\n` + msgPremium('Jogar sem limite'))
      return true
    }
  }
  if (CMD_FIGURINHA.includes(cmd)) {
    const r = consumir(jid, 'figurinhas')
    if (!r.ok) {
      await enviar(sock, jid, `🚫 Acabaram as *${r.limite} figurinhas grátis* de hoje.\n\n` + msgPremium('Figurinha sem limite'))
      return true
    }
  }
  return false
}

// ---------- texto de divulgação (o dono copia e cola) ----------
const textoDivulgacao = (numeroBot) => `⚡🎲 *CONHEÇAM O ZIPZAP!* 🎲⚡

Seu grupo anda parado? O *ZipZap* é um bot que deixa qualquer grupo de WhatsApp muito mais divertido! 🔥

🎮 *Jogos para o grupo todo:*
🪢 Forca  •  ❓ Quiz  •  ✍️ Adedonha (Stop)
🔀 Palavra embaralhada  •  🔢 Adivinhe o número  •  🚩 Bandeiras
🍻 Eu nunca  •  🎯 Verdade ou desafio
🏆 Com *ranking* para ver quem manda no grupo!

🖼️ *Figurinhas na hora:* mandou foto ou vídeo, virou figurinha!
🔊 *NOVO: figurinha COM SOM!* O vídeo vira figurinha que toca o áudio, igual às novas do WhatsApp 😎 _(Premium)_

🛠️ *E ainda:* sorteios, lembretes, marcar todos, anti-link e boas-vindas automáticas.

💸 *Pode testar de graça!* É só adicionar e usar.
💎 Tudo liberado e ilimitado por apenas *R$ ${preco}/mês* no Pix.

👉 *Como colocar no seu grupo:*
1️⃣ Salve o número: wa.me/${numeroBot}
2️⃣ Adicione no grupo como qualquer contato
3️⃣ Mande *!menu* e divirta-se! 🥳

_Bora deixar o seu grupo vivo de novo?_ 😉`

// ---------- comandos do dono ----------
const resumoGrupos = () => {
  const gs = listaGrupos()
  const prem = gs.filter((g) => grupoAtivo(g.jid)), gratis = gs.filter((g) => !grupoAtivo(g.jid))
  const val = (jid) => { const e = expiraEm(jid); return e - Date.now() > 3650 * 86400000 ? '♾️' : `até ${formatarData(e).slice(0, 5)}` }
  return `📊 *AGORA:* ${gs.length} grupo(s) — 💎 ${prem.length} Premium · 🆓 ${gratis.length} grátis\n` +
    prem.map((g) => `💎 ${g.nome} (${val(g.jid)})`).join('\n') + (prem.length ? '\n' : '') +
    gratis.map((g) => `🆓 ${g.nome}`).join('\n') +
    `\n📩 Interessados no privado: ${Object.keys(interessados).length}`
}
const menuDono = () => {
  const L = '━━━━━━━━━━━━━━'
  return `👑 *PAINEL DO DONO — ${NOME_DO_PRODUTO}*
_Mande aqui no privado do bot (exceto onde diz "no grupo")_
${L}
${resumoGrupos()}
${L}
💰 *VENDAS*
📊 *!vendas* — total vendido, grupos ativos, indicações
📣 *!divulgar* — texto pronto para divulgar o bot
${L}
🎟️ *CÓDIGOS DE ATIVAÇÃO*
➕ *!gerarcodigo 30* — 1 código de 30 dias
➕ *!gerarcodigo 30 5* — 5 códigos de 30 dias
♾️ *!gerarcodigo vitalicio* — código vitalício
📋 *!codigos* — códigos ainda não usados
     ↳ o cliente ativa no grupo com *!ativar CODIGO*
${L}
💎 *LIBERAR SEM CÓDIGO* _(mande no grupo)_
✅ *!liberar 30* — libera o grupo por 30 dias
♾️ *!liberar vitalicio* — libera para sempre
${L}
💬 *CLIENTES* _(no privado do bot)_
📩 *!responder NUMERO texto* — responde um cliente pelo número do bot
${L}
🛟 *CONTRA BANIMENTO*
📋 *!grupos* — grupos salvos e com link de volta
📣 *!avisar texto* — aviso em todos os grupos
🕒 *!agendaraviso 19:00 texto* — aviso agendado
❌ *!cancelaraviso* — cancela o aviso agendado
🔁 *!reentrar* — (no número novo) volta aos grupos
${L}
📌 Preço, limites do grátis e bônus de indicação ficam no *config.js*`
}
async function comandoDono(sock, m, cmd, args, ehGrupo) {
  const jid = m.key.remoteJid
  if (await comandoDonoReserva(sock, m, cmd, args)) return true
  switch (cmd) {
    case 'responder': {
      const [alvo, ...resto] = args
      const texto = resto.join(' ').trim()
      if (!alvo || !texto) {
        const lista = Object.entries(interessados).sort((a, b) => b[1].ultimaResposta - a[1].ultimaResposta).slice(0, 5)
        await enviar(sock, jid, `Use: *${PREFIXO}responder NUMERO sua mensagem*\nEx.: ${PREFIXO}responder 5544988220074 Oi! Tudo bem?\n\n` +
          (lista.length ? `📩 *Últimos interessados:*\n` + lista.map(([k, v]) => `• ${v.nome}: ${k}`).join('\n') : ''))
        return true
      }
      const res = await responderCliente(sock, alvo, texto)
      await enviar(sock, jid, res.ok ? `✅ Mandei para ${res.nome || alvo}.` : `⚠️ Não achei esse número no WhatsApp. Confira com DDD (ex.: 5544988220074).`)
      return true
    }
    case 'gerarcodigo':
    case 'codigo': {
      const vitalicio = /^vital/i.test(args[0] || '')
      const dias = vitalicio ? VITALICIO : Math.max(1, Math.min(VITALICIO, parseInt(args[0]) || DIAS_ASSINATURA))
      const qtd = Math.max(1, Math.min(20, parseInt(args[1]) || 1))
      const codigos = Array.from({ length: qtd }, () => gerarCodigo(dias))
      await enviar(sock, jid,
        `🎟️ *${qtd} código(s) ${dias >= VITALICIO ? 'VITALÍCIO(S) ♾️' : `de ${dias} dias`}:*\n\n${codigos.join('\n')}\n\n` +
        `O cliente ativa no grupo dele com:\n*${PREFIXO}ativar CODIGO*`)
      return true
    }
    case 'codigos': {
      const livres = codigosLivres()
      await enviar(sock, jid, livres.length
        ? `🎟️ *Códigos não usados (${livres.length}):*\n\n${livres.map(([c, d]) => `${c} — ${d.dias} dias`).join('\n')}`
        : 'Nenhum código livre. Gere com *!gerarcodigo 30*')
      return true
    }
    case 'liberar': {
      if (!ehGrupo) {
        await enviar(sock, jid, 'Use *!liberar 30* dentro do grupo que você quer liberar.')
        return true
      }
      const dias = /^vital/i.test(args[0] || '') ? VITALICIO : Math.max(1, parseInt(args[0]) || DIAS_ASSINATURA)
      const expira = ativarGrupo(jid, dias, 'dono')
      await enviar(sock, jid, `✅ Grupo liberado pelo dono ${validade(expira)} 🎉`)
      return true
    }
    case 'vendas': {
      const pags = Object.values(db().pagamentos).filter((p) => p.status === 'approved')
      const total = pags.reduce((s, p) => s + (p.valor || 0), 0)
      const ativos = Object.entries(db().grupos).filter(([, g]) => g.expira > Date.now())
      const ultimas = pags.sort((a, b) => (b.aprovadoEm || 0) - (a.aprovadoEm || 0)).slice(0, 5)
        .map((p) => `• ${formatarData(p.aprovadoEm || p.criado)} — ${p.nomeGrupo} — R$ ${p.valor.toFixed(2).replace('.', ',')}`)
      await enviar(sock, jid,
        `📊 *VENDAS*\n\n💰 Total via Pix: *R$ ${total.toFixed(2).replace('.', ',')}* (${pags.length} pagamentos)\n` +
        `💎 Grupos premium ativos: *${ativos.length}*\n` +
        `🎟️ Códigos livres: *${codigosLivres().length}*\n` +
        `🎁 Indicações: *${totalIndicacoes().indicados}* (assinaram: *${totalIndicacoes().pagaram}*)\n` +
        `🔑 Mercado Pago: *${lerCredenciais() ? 'configurado ✅' : 'NÃO configurado ❌'}*` +
        (ultimas.length ? `\n\n*Últimas vendas:*\n${ultimas.join('\n')}` : ''))
      return true
    }
    case 'divulgar':
    case 'divulgacao': {
      if (ehGrupo) return false
      await enviar(sock, jid, '📣 Texto de divulgação pronto — segure a próxima mensagem para *copiar* ou *encaminhar*:')
      await enviar(sock, jid, textoDivulgacao(numero(sock.user?.id)))
      return true
    }

    case 'menu':
    case 'ajuda':
      if (ehGrupo) return false // no grupo, mostra o menu normal
      // no privado, cai no menu do dono
    case 'dono': {
      await enviar(sock, jid, menuDono())
      return true
    }
  }
  return false
}
