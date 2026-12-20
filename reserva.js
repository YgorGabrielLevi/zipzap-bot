// Plano contra banimento: guarda os grupos (e links de convite) para o número reserva voltar,
// avisa em massa quando o dono pedir e alerta no PC se o número cair.
import fs from 'fs'
import { exec } from 'child_process'
import { PREFIXO, NUMERO_RESERVA, NOME_DO_PRODUTO, NUMERO_DO_DONO } from './config.js'

const ARQ = './grupos-salvos.json'
let salvos = {}
try { salvos = JSON.parse(fs.readFileSync(ARQ, 'utf8')) } catch {}
const salvar = () => fs.writeFileSync(ARQ, JSON.stringify(salvos, null, 2))

const numero = (id = '') => id.split('@')[0].split(':')[0]
const DIA = 24 * 3600 * 1000
const esperar = (ms) => new Promise((r) => setTimeout(r, ms))
const enviar = (sock, jid, text) => sock.sendMessage(jid, { text })

// grupos que o bot já conhece (usado para se apresentar só uma vez em grupo novo)
export const grupoConhecido = (jid) => !!salvos[jid]
export const listaGrupos = () => Object.entries(salvos).map(([jid, g]) => ({ jid, nome: g.nome }))
export function registrarGrupo(jid, nome) {
  const reg = (salvos[jid] ??= { nome: nome || 'grupo', convite: null })
  reg.nome = nome || reg.nome
  reg.visto = Date.now()
  reg.proximoLembrete ??= Date.now() + DIA
  salvar()
}

// rodapé usado no menu, na apresentação e no !plano
export const rodapeReserva = () => {
  const n = (NUMERO_RESERVA || '').replace(/\D/g, '')
  return n ? `\n\n📌 *Número reserva:* wa.me/${n}\nSalve! Se eu sumir, é por lá que eu volto.` : ''
}

const lembreteAdmin = () =>
  `🛟 *Pessoal, não esqueçam de me colocar como admin do grupo!*\n\n` +
  `Assim, se um dia meu número cair, eu consigo *voltar sozinho* com número novo, ` +
  `sem ninguém precisar fazer nada.\n\n` +
  `👉 Um admin toca no *nome do grupo* > *${NOME_DO_PRODUTO}* > *Tornar admin do grupo*` + rodapeReserva()

// ---------- guardar grupos e links de convite ----------
let aoDescobrirGrupo = null // chamado quando aparece um grupo que o bot não conhecia (para se apresentar)

async function atualizarGrupos(sock) {
  let grupos = {}
  try { grupos = await sock.groupFetchAllParticipating() } catch (e) {
    console.error('Não consegui listar os grupos:', e.message)
    return
  }
  const meus = [sock.user?.id, sock.user?.lid].filter(Boolean).map(numero)
  const jaTinhaGrupos = Object.keys(salvos).length > 0 // na primeira vez (lista vazia) não sai se apresentando em todos
  for (const [jid, g] of Object.entries(grupos)) {
    if (!salvos[jid] && jaTinhaGrupos && aoDescobrirGrupo) {
      await aoDescobrirGrupo(jid, g.subject).catch(() => {})
      await esperar(3000)
    }
    const reg = (salvos[jid] ??= { nome: g.subject, convite: null })
    reg.nome = g.subject
    reg.visto = Date.now()
    const souAdmin = g.participants?.some((p) => p.admin && meus.includes(numero(p.id)))
    reg.admin = !!souAdmin
    if (souAdmin) {
      try {
        reg.convite = await sock.groupInviteCode(jid)
        reg.conviteEm = Date.now()
      } catch {}
      await esperar(1500)
    } else {
      // lembrete: 1 dia depois de entrar no grupo e depois 1 vez por semana
      reg.proximoLembrete ??= Date.now() + DIA
      if (Date.now() >= reg.proximoLembrete) {
        reg.proximoLembrete = Date.now() + 7 * DIA
        try { await enviar(sock, jid, lembreteAdmin()) } catch {}
        await esperar(3000)
      }
    }
  }
  salvar()
}

// ---------- aviso em todos os grupos (na hora ou agendado) ----------
async function avisarGrupos(sock, texto) {
  const alvos = Object.keys(salvos)
  let ok = 0
  for (const jid of alvos) {
    try { await enviar(sock, jid, `📣 *Aviso do ${NOME_DO_PRODUTO}*\n\n${texto}`); ok++ } catch {}
    await esperar(15000)
  }
  return { ok, total: alvos.length }
}

// O aviso agendado fica no arquivo aviso-agendado.json: { "quando": <ms>, "texto": "...", "enviado": false }
const ARQ_AVISO = './aviso-agendado.json'
const lerAviso = () => { try { return JSON.parse(fs.readFileSync(ARQ_AVISO, 'utf8')) } catch { return null } }
const gravarAviso = (a) => fs.writeFileSync(ARQ_AVISO, JSON.stringify(a, null, 2))
const horaBR = (ms) => new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const donoJid = () => `${String(NUMERO_DO_DONO).replace(/\D/g, '')}@s.whatsapp.net`

let sockAtual = null
async function checarAvisoAgendado() {
  const a = lerAviso()
  if (!a || a.enviado || !a.texto || !sockAtual || Date.now() < a.quando) return
  a.enviado = true
  gravarAviso(a)
  if (Date.now() - a.quando > 2 * 3600 * 1000) return // passou muito da hora (bot estava desligado): não manda atrasado
  const { ok, total } = await avisarGrupos(sockAtual, a.texto)
  try { await enviar(sockAtual, donoJid(), `✅ Aviso agendado enviado em ${ok} de ${total} grupo(s).`) } catch {}
  if (a.sairDepois) await sairDeTodosOsGrupos(sockAtual)
}

// sai de todos os grupos (usado na desativação do bot), devagar para não parecer robô
async function sairDeTodosOsGrupos(sock) {
  let grupos = {}
  try { grupos = await sock.groupFetchAllParticipating() } catch {}
  const alvos = [...new Set([...Object.keys(grupos), ...Object.keys(salvos)])]
  let ok = 0
  for (const jid of alvos) {
    try { await sock.groupLeave(jid); ok++ } catch {}
    await esperar(5000)
  }
  try { await enviar(sock, donoJid(), `👋 Saí de ${ok} grupo(s). Agora é só fechar a janela preta do bot no PC.`) } catch {}
}

let iniciado = false
export function iniciarReserva(sock, aoDescobrir) {
  if (aoDescobrir) aoDescobrirGrupo = aoDescobrir
  sockAtual = sock
  setTimeout(() => atualizarGrupos(sock).catch(() => {}), 30000)
  if (iniciado) return
  iniciado = true
  setInterval(() => atualizarGrupos(sockAtual).catch(() => {}), 6 * 3600 * 1000)
  setInterval(() => checarAvisoAgendado().catch(() => {}), 30000)
}

// ---------- comandos do dono ----------
export async function comandoDonoReserva(sock, m, cmd, args) {
  const origem = m.key.remoteJid
  switch (cmd) {
    case 'grupos': {
      const lista = Object.values(salvos)
      const comConvite = lista.filter((g) => g.convite).length
      await enviar(sock, origem,
        `📋 *GRUPOS SALVOS*\n\n` +
        `Total: *${lista.length}*\n🔗 Com link de convite (bot é admin): *${comConvite}*\n` +
        `⚠️ Sem link: *${lista.length - comConvite}* — se o número cair, esses precisam adicionar o reserva na mão.\n\n` +
        `💡 Peça para os donos dos grupos deixarem o bot como *admin*: assim eu guardo o link e volto sozinho.`)
      return true
    }

    case 'avisar': {
      const texto = args.join(' ').trim()
      if (!texto) {
        await enviar(sock, origem, `Use: *${PREFIXO}avisar sua mensagem* — manda o aviso em todos os grupos (devagar, para não parecer spam).\n` +
          `Para agendar: *${PREFIXO}agendaraviso 19:00 sua mensagem*`)
        return true
      }
      await enviar(sock, origem, `📣 Enviando para ${Object.keys(salvos).length} grupo(s), um a cada 15s...`)
      const { ok, total } = await avisarGrupos(sock, texto)
      await enviar(sock, origem, `✅ Aviso enviado em ${ok} de ${total} grupo(s).`)
      return true
    }

    case 'agendaraviso': {
      const hora = (args[0] || '').match(/^(\d{1,2})[:h](\d{2})?$/i)
      const texto = args.slice(1).join(' ').trim()
      if (!hora || !texto) {
        const a = lerAviso()
        await enviar(sock, origem,
          `Use: *${PREFIXO}agendaraviso 19:00 sua mensagem* — manda em todos os grupos nesse horário (hoje, ou amanhã se já passou).\n` +
          `Cancelar: *${PREFIXO}cancelaraviso*` +
          (a && !a.enviado ? `\n\n🕒 Agendado para *${horaBR(a.quando)}*:\n${a.texto}` : ''))
        return true
      }
      // horário de Brasília (UTC-3)
      const agora = new Date()
      const br = new Date(agora.getTime() - 3 * 3600 * 1000)
      let quando = Date.UTC(br.getUTCFullYear(), br.getUTCMonth(), br.getUTCDate(), +hora[1], +(hora[2] || 0)) + 3 * 3600 * 1000
      if (quando <= agora.getTime()) quando += 24 * 3600 * 1000
      gravarAviso({ quando, texto, enviado: false })
      await enviar(sock, origem, `🕒 Combinado! Vou mandar o aviso em ${Object.keys(salvos).length} grupo(s) em *${horaBR(quando)}*.\nCancelar: *${PREFIXO}cancelaraviso*`)
      return true
    }

    case 'sairdetodos': {
      if (args[0] !== 'confirmar') {
        await enviar(sock, origem, `⚠️ Isso tira o bot de TODOS os grupos. Para confirmar: *${PREFIXO}sairdetodos confirmar*`)
        return true
      }
      await enviar(sock, origem, '👋 Saindo de todos os grupos, um a cada 5s...')
      await sairDeTodosOsGrupos(sock)
      return true
    }

    case 'cancelaraviso': {
      const a = lerAviso()
      if (!a || a.enviado) { await enviar(sock, origem, 'Não tem nenhum aviso agendado.'); return true }
      gravarAviso({ ...a, enviado: true, cancelado: true })
      await enviar(sock, origem, '❌ Aviso agendado cancelado.')
      return true
    }

    case 'reentrar': {
      const comConvite = Object.entries(salvos).filter(([, g]) => g.convite)
      if (!comConvite.length) {
        await enviar(sock, origem, 'Não tenho nenhum link de convite salvo. 😕')
        return true
      }
      let atuais = {}
      try { atuais = await sock.groupFetchAllParticipating() } catch {}
      const faltando = comConvite.filter(([jid]) => !atuais[jid])
      await enviar(sock, origem, `🔁 Entrando em ${faltando.length} grupo(s), um a cada 40s para não chamar atenção...`)
      let ok = 0
      const falhas = []
      for (const [jid, g] of faltando) {
        try {
          const novoJid = await sock.groupAcceptInvite(g.convite)
          await esperar(5000)
          await enviar(sock, novoJid || jid,
            `⚡ *Voltei!* Sou o *${NOME_DO_PRODUTO}* com número novo.\n` +
            `Tudo continua igual — inclusive a assinatura do grupo. Manda *${PREFIXO}menu* 🎲`)
          ok++
        } catch (e) {
          falhas.push(g.nome)
        }
        await esperar(40000)
      }
      await enviar(sock, origem,
        `✅ Voltei para *${ok}* grupo(s).` +
        (falhas.length ? `\n⚠️ Não consegui entrar em: ${falhas.join(', ')} (link pode ter sido trocado).` : ''))
      return true
    }
  }
  return false
}

// ---------- alerta no PC quando o número cai ----------
export function alertarQueda(motivo) {
  const msg = `${new Date().toLocaleString('pt-BR')} - NUMERO DO BOT CAIU (${motivo})\n`
  try { fs.appendFileSync('erros.log', msg) } catch {}
  console.log('\n🚨🚨 O NÚMERO DO BOT FOI DESCONECTADO OU BANIDO 🚨🚨')
  console.log('Veja o arquivo TROCAR-NUMERO.txt na pasta do bot.\n')
  if (process.platform === 'win32') {
    const texto = `O numero do ${NOME_DO_PRODUTO} foi desconectado ou banido (${motivo}). Veja o arquivo TROCAR-NUMERO.txt na pasta do bot.`
    exec(`powershell -NoProfile -WindowStyle Hidden -Command "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('${texto}','${NOME_DO_PRODUTO}','OK','Warning')"`)
  }
}
