import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import sharp from 'sharp'
import ffmpegPath from 'ffmpeg-static'
import { downloadMediaMessage } from '@whiskeysockets/baileys'
import { PREFIXO } from './config.js'
import { grupoAtivo } from './licencas.js'
import { enviarFigurinhaComSom } from './figsom.js'

// ---------- configurações por grupo (salvas em grupos.json) ----------
const ARQ_GRUPOS = './grupos.json'
let grupos = {}
try { grupos = JSON.parse(fs.readFileSync(ARQ_GRUPOS, 'utf8')) } catch { grupos = {} }
const salvarGrupos = () => fs.writeFileSync(ARQ_GRUPOS, JSON.stringify(grupos, null, 2))
const cfg = (jid) => (grupos[jid] ??= { antilink: false, boasvindas: true })

const numero = (id = '') => id.split('@')[0].split(':')[0]
const marcar = (id) => '@' + numero(id)
const enviar = (sock, jid, text, mentions) =>
  sock.sendMessage(jid, mentions ? { text, mentions } : { text })

export async function ehAdmin(sock, jid, usuario) {
  const meta = await sock.groupMetadata(jid)
  const p = meta.participants.find((x) => numero(x.id) === numero(usuario) ||
    (x.phoneNumber && numero(x.phoneNumber) === numero(usuario)) ||
    (x.lid && numero(x.lid) === numero(usuario)))
  return !!p?.admin
}

async function botEhAdmin(sock, jid) {
  const meta = await sock.groupMetadata(jid)
  const meus = [sock.user?.id, sock.user?.lid].filter(Boolean).map(numero)
  return meta.participants.some((p) => p.admin && meus.includes(numero(p.id)))
}

// ---------- FIGURINHAS ----------
function rodarFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args)
    let erro = ''
    p.stderr.on('data', (d) => { erro += d })
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(erro.slice(-300)))))
  })
}

export async function imagemParaFigurinha(buffer) {
  return sharp(buffer)
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 80 })
    .toBuffer()
}

export async function videoParaFigurinha(buffer) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fig-'))
  const entrada = path.join(tmp, 'entrada.mp4')
  const saida = path.join(tmp, 'saida.webp')
  fs.writeFileSync(entrada, buffer)
  try {
    for (const q of [50, 30, 15]) { // reduz a qualidade se ficar grande demais
      await rodarFfmpeg([
        '-y', '-i', entrada, '-t', '6', '-an',
        '-vf', 'fps=12,scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000',
        '-vcodec', 'libwebp', '-lossless', '0', '-q:v', String(q), '-loop', '0', '-preset', 'default',
        saida
      ])
      const out = fs.readFileSync(saida)
      if (out.length < 1000 * 1024) return out
    }
    throw new Error('Vídeo grande demais para virar figurinha')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

async function fazerFigurinha(sock, m) {
  const jid = m.key.remoteJid
  const msg = m.message || {}
  const ctx = msg.extendedTextMessage?.contextInfo || msg.imageMessage?.contextInfo || msg.videoMessage?.contextInfo
  const citada = ctx?.quotedMessage

  // a mídia pode estar na própria mensagem (legenda !fig) ou na mensagem respondida
  let alvo = null
  if (msg.imageMessage || msg.videoMessage) alvo = m
  else if (citada?.imageMessage || citada?.videoMessage || citada?.stickerMessage) {
    alvo = { key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant }, message: citada }
  }
  if (!alvo) {
    return enviar(sock, jid, `📸 Mande uma *foto ou vídeo curto* com a legenda *${PREFIXO}fig*, ou responda uma foto com *${PREFIXO}fig*.`)
  }

  const ehVideo = !!alvo.message.videoMessage
  if (ehVideo && (alvo.message.videoMessage.seconds || 0) > 10) {
    return enviar(sock, jid, '⏱️ Vídeo muito longo! Mande um de até 10 segundos.')
  }

  try {
    const buffer = await downloadMediaMessage(alvo, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage })
    const figurinha = ehVideo ? await videoParaFigurinha(buffer) : await imagemParaFigurinha(buffer)
    await sock.sendMessage(jid, { sticker: figurinha }, { quoted: m })
  } catch (e) {
    console.error('Erro na figurinha:', e.message)
    await enviar(sock, jid, '😕 Não consegui fazer essa figurinha. Tenta com outra imagem ou um vídeo menor.')
  }
}

// ---------- FIGURINHA COM SOM ----------
// Formato oficial do WhatsApp (nov/2026): a figurinha leva o som dentro dela (ver figsom.js).
// Se der erro no formato novo, cai no jeito antigo: figurinha + o som em seguida, como áudio.
async function extrairAudio(buffer) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'som-'))
  const entrada = path.join(tmp, 'entrada.mp4')
  const saida = path.join(tmp, 'saida.ogg')
  fs.writeFileSync(entrada, buffer)
  try {
    await rodarFfmpeg(['-y', '-i', entrada, '-vn', '-t', '10', '-ac', '1', '-c:a', 'libopus', '-b:a', '48k', saida])
    return fs.readFileSync(saida)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

async function fazerFigurinhaComSom(sock, m) {
  const jid = m.key.remoteJid
  const msg = m.message || {}
  const ctx = msg.extendedTextMessage?.contextInfo || msg.videoMessage?.contextInfo
  const citada = ctx?.quotedMessage
  let alvo = null
  if (msg.videoMessage) alvo = m
  else if (citada?.videoMessage) alvo = { key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant }, message: citada }
  if (!alvo) {
    return enviar(sock, jid, `🔊 *Figurinha com som:* mande um *vídeo curto* com a legenda *${PREFIXO}figsom*, ou responda um vídeo com *${PREFIXO}figsom*.`)
  }
  const segVideo = alvo.message.videoMessage.seconds || 0
  if (segVideo > 30) {
    return enviar(sock, jid, '⏱️ Vídeo muito longo! Mande um de até 30 segundos (a figurinha usa os 6 primeiros).')
  }
  try {
    const buffer = await downloadMediaMessage(alvo, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage })
    const figurinha = await videoParaFigurinha(buffer)
    const duracao = Math.min(6, segVideo || 6) // a figurinha usa até 6 s do vídeo
    try {
      const comSom = await enviarFigurinhaComSom(sock, jid, buffer, figurinha, duracao, m)
      if (comSom) {
        if (segVideo > 6) await enviar(sock, jid, `✂️ O vídeo tinha ${segVideo}s, então usei só os *6 primeiros segundos* (é o limite da figurinha com som). Quer outro trecho? Corte o vídeo e mande de novo 😉`)
        return
      }
      await sock.sendMessage(jid, { sticker: figurinha }, { quoted: m })
      return enviar(sock, jid, '🔇 Esse vídeo não tem som — mandei só a figurinha.')
    } catch (e) {
      console.error('Figurinha com som (formato novo) falhou, usando o jeito antigo:', e.message)
      try { fs.appendFileSync('erros.log', `${new Date().toLocaleString('pt-BR')} - Figurinha com som (formato novo) falhou: ${e.message}\n`) } catch {}
    }
    const enviada = await sock.sendMessage(jid, { sticker: figurinha }, { quoted: m })
    try {
      const audio = await extrairAudio(buffer)
      await sock.sendMessage(jid, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: enviada })
    } catch {
      await enviar(sock, jid, '🔇 Esse vídeo não tem som — mandei só a figurinha.')
    }
  } catch (e) {
    console.error('Erro na figurinha com som:', e.message)
    await enviar(sock, jid, '😕 Não consegui fazer essa figurinha com som. Tenta com outro vídeo curto.')
  }
}

// ---------- LEMBRETES ----------
function calcularEspera(quando) {
  const rel = quando.match(/^(\d+)\s*(m|min|h)$/i)
  if (rel) return Number(rel[1]) * (rel[2].toLowerCase().startsWith('h') ? 3600000 : 60000)
  const hora = quando.match(/^(\d{1,2})(?:[:h](\d{2})?)?h?$/i)
  if (hora) {
    const agora = new Date()
    const alvo = new Date(agora)
    alvo.setHours(Number(hora[1]), Number(hora[2] || 0), 0, 0)
    if (alvo <= agora) alvo.setDate(alvo.getDate() + 1)
    return alvo - agora
  }
  return null
}

// ---------- roteador dos extras ----------
// retorna true se tratou a mensagem
export async function tratarExtras(sock, m, texto) {
  const jid = m.key.remoteJid
  const usuario = m.key.participant || jid
  const config = cfg(jid)

  // ANTI-LINK: apaga links de quem não é admin
  if (config.antilink && grupoAtivo(jid) && /(https?:\/\/|www\.|chat\.whatsapp\.com)/i.test(texto)) {
    if (!(await ehAdmin(sock, jid, usuario)) && (await botEhAdmin(sock, jid))) {
      await sock.sendMessage(jid, { delete: m.key })
      await enviar(sock, jid, `🚫 ${marcar(usuario)}, links não são permitidos aqui!`, [usuario])
      return true
    }
  }

  if (!texto.startsWith(PREFIXO)) return false
  const [cmdBruto, ...resto] = texto.slice(PREFIXO.length).trim().split(/\s+/)
  const cmd = (cmdBruto || '').toLowerCase()
  const args = resto.join(' ')

  switch (cmd) {
    case 'figsom':
    case 'ss':
    case 'som':
      await fazerFigurinhaComSom(sock, m)
      return true

    case 'fig':
    case 'f':
    case 's':
    case 'sticker':
    case 'figurinha':
      await fazerFigurinha(sock, m)
      return true

    case 'todos':
    case 'marcar': {
      if (!(await ehAdmin(sock, jid, usuario))) {
        await enviar(sock, jid, '⚠️ Só admins podem marcar todo mundo.')
        return true
      }
      const meta = await sock.groupMetadata(jid)
      const ids = meta.participants.map((p) => p.id)
      await enviar(sock, jid, `📢 ${args || 'Atenção, galera!'}\n\n${ids.map(marcar).join(' ')}`, ids)
      return true
    }

    case 'lembrete': {
      const [quando, ...txt] = resto
      const espera = quando ? calcularEspera(quando) : null
      if (!espera || !txt.length) {
        await enviar(sock, jid,
          `⏰ Use assim:\n*${PREFIXO}lembrete 20:30 jogo de hoje*\n*${PREFIXO}lembrete 15m pizza chegando*\n*${PREFIXO}lembrete 2h reunião*`)
        return true
      }
      if (espera > 24 * 3600000) {
        await enviar(sock, jid, '⏰ Só consigo lembrar em até 24 horas.')
        return true
      }
      const mensagem = txt.join(' ')
      setTimeout(() => {
        enviar(sock, jid, `⏰ *LEMBRETE* de ${marcar(usuario)}:\n${mensagem}`, [usuario]).catch(() => {})
      }, espera)
      const hora = new Date(Date.now() + espera).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
      await enviar(sock, jid, `✅ Beleza! Vou lembrar às *${hora}*.`)
      return true
    }

    case 'antilink':
    case 'boasvindas': {
      if (!(await ehAdmin(sock, jid, usuario))) {
        await enviar(sock, jid, '⚠️ Só admins podem mudar isso.')
        return true
      }
      const ligar = /^(on|ligar|sim|ativar)$/i.test(args) ? true : /^(off|desligar|nao|não|desativar)$/i.test(args) ? false : !config[cmd]
      config[cmd] = ligar
      salvarGrupos()
      let aviso = ''
      if (cmd === 'antilink' && ligar && !(await botEhAdmin(sock, jid))) {
        aviso = '\n⚠️ Para apagar links, o bot precisa ser *admin* do grupo.'
      }
      await enviar(sock, jid, `${cmd === 'antilink' ? '🚫 Anti-link' : '👋 Boas-vindas'}: *${ligar ? 'LIGADO' : 'DESLIGADO'}*${aviso}`)
      return true
    }
  }
  return false
}

// ---------- BOAS-VINDAS ----------
export async function tratarEntradaNoGrupo(sock, { id: jid, participants, action }) {
  if (action !== 'add' || !cfg(jid).boasvindas || !grupoAtivo(jid)) return
  const ids = participants.map((p) => (typeof p === 'string' ? p : p.id)).filter(Boolean)
  const meus = [sock.user?.id, sock.user?.lid].filter(Boolean).map(numero)
  const novos = ids.filter((id) => !meus.includes(numero(id)))
  if (!novos.length) return
  const meta = await sock.groupMetadata(jid)
  await enviar(sock, jid,
    `👋 Bem-vindo(a) ao *${meta.subject}*, ${novos.map(marcar).join(', ')}!\n` +
    `Manda *${PREFIXO}menu* pra ver os jogos 🎲`, novos)
}

export const MENU_EXTRAS = `
🖼️ *${PREFIXO}fig* — foto ou vídeo curto vira figurinha (na legenda ou respondendo)
🔊 *${PREFIXO}figsom* — vídeo curto vira figurinha COM SOM (Premium)
📢 *${PREFIXO}todos* [mensagem] — marca todo mundo (só admins)
⏰ *${PREFIXO}lembrete* 20:30 texto — lembrete no grupo (ou 15m, 2h)
🚫 *${PREFIXO}antilink* — liga/desliga o anti-link (só admins)
👋 *${PREFIXO}boasvindas* — liga/desliga as boas-vindas (só admins)`
