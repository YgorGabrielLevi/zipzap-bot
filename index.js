import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
  jidNormalizedUser
} from '@whiskeysockets/baileys'
import pino from 'pino'
import qrcode from 'qrcode-terminal'
import fs from 'fs'

const status = (t) => { try { fs.writeFileSync('status.txt', `${new Date().toLocaleString('pt-BR')} - ${t}\n`) } catch {} }
import { NUMERO_DO_BOT, NOME_DO_PRODUTO, PREFIXO } from './config.js'
import { tratarMensagem, tratarSemTexto, jogoAtivo, vdAtivo } from './jogos.js'
import { tratarExtras, tratarEntradaNoGrupo } from './extras.js'
import { tratarAssinatura, tratarEntradaBot, tratarGrupoNovo, apresentarSeNovo, apresentar, iniciarAssinaturas, ehDono, registrarErro, tratarPrivado } from './assinatura.js'
import { iniciarReserva, alertarQueda } from './reserva.js'

function pegarTexto(m) {
  const msg = m.message || {}
  return (
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    ''
  ).trim()
}

// aplica nome, recado e foto do perfil (uma vez, quando existir perfil.png na pasta)
async function aplicarPerfil(sock) {
  if (!fs.existsSync('perfil.png')) return
  try {
    const eu = jidNormalizedUser(sock.user.id)
    await sock.updateProfilePicture(eu, fs.readFileSync('perfil.png'))
    await sock.updateProfileName(NOME_DO_PRODUTO)
    await sock.updateProfileStatus('🎲 Bot de jogos e figurinhas para grupos. Me adicione e mande !menu').catch(() => {})
    fs.renameSync('perfil.png', 'perfil-aplicado.png')
    console.log('🖼️ Foto e nome do perfil atualizados!')
    status('CONECTADO (perfil atualizado)')
  } catch (e) {
    console.error('Erro ao atualizar perfil:', e.message)
    try { fs.appendFileSync('erros.log', `${new Date().toLocaleString('pt-BR')} - Erro ao atualizar perfil: ${e.message}\n`) } catch {}
  }
}

// aplica recado e descrição do perfil comercial (uma vez, quando existir perfil-texto.json na pasta)
async function aplicarTextosPerfil(sock) {
  if (!fs.existsSync('perfil-texto.json')) return
  try {
    const t = JSON.parse(fs.readFileSync('perfil-texto.json', 'utf8'))
    const feito = []
    if (t.recado) { await sock.updateProfileStatus(t.recado); feito.push('recado') }
    const biz = {}
    for (const k of ['description', 'email', 'address']) if (t[k]) biz[k] = t[k]
    if (t.websites?.length) biz.websites = t.websites
    if (Object.keys(biz).length) { await sock.updateBussinesProfile(biz); feito.push('perfil comercial') }
    fs.renameSync('perfil-texto.json', 'perfil-texto-aplicado.json')
    console.log(`📝 Perfil atualizado: ${feito.join(' e ')}`)
    status(`CONECTADO (perfil atualizado: ${feito.join(' e ')})`)
  } catch (e) {
    console.error('Erro ao atualizar textos do perfil:', e.message)
    try { fs.appendFileSync('erros.log', `${new Date().toLocaleString('pt-BR')} - Erro ao atualizar textos do perfil: ${e.message}\n`) } catch {}
  }
}

async function iniciar() {
  const { state, saveCreds } = await useMultiFileAuthState('auth')
  const { version } = await fetchLatestBaileysVersion()

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false
  })

  sock.ev.on('creds.update', saveCreds)

  let pediuCodigo = false

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update

    if (qr && !sock.authState.creds.registered) {
      const numero = (NUMERO_DO_BOT || '').replace(/\D/g, '')
      if (numero && !pediuCodigo) {
        pediuCodigo = true
        try {
          const codigo = await sock.requestPairingCode(numero)
          console.log('\n==============================================')
          console.log(`  CÓDIGO DE PAREAMENTO: ${codigo}`)
          console.log('==============================================')
          console.log('No celular do bot: WhatsApp > Aparelhos conectados >')
          console.log('Conectar aparelho > "Conectar com número de telefone"')
          console.log('e digite o código acima.\n')
          status(`CODIGO DE PAREAMENTO: ${codigo}`)
        } catch (e) {
          console.log('Não deu para gerar o código. Escaneie o QR Code:')
          status(`ERRO ao gerar codigo: ${e?.message}`)
          qrcode.generate(qr, { small: true })
        }
      } else if (!numero) {
        console.log('Escaneie o QR Code no WhatsApp do bot (Aparelhos conectados):')
        qrcode.generate(qr, { small: true })
      }
    }

    if (connection === 'open') {
      console.log('✅ Bot conectado! Adicione o número dele no grupo e mande !menu')
      status('CONECTADO')
      iniciarAssinaturas(sock)
      iniciarReserva(sock, (jid, nome) => apresentar(sock, jid, nome))
      aplicarPerfil(sock)
      setTimeout(() => aplicarTextosPerfil(sock), 5000)
    }

    if (connection === 'close') {
      const codigo = lastDisconnect?.error?.output?.statusCode
      if (codigo === DisconnectReason.loggedOut || codigo === DisconnectReason.forbidden) {
        const motivo = codigo === DisconnectReason.forbidden ? 'bloqueado/banido' : 'desconectado do celular ou banido'
        status(`NUMERO CAIU (${motivo}) - veja TROCAR-NUMERO.txt`)
        alertarQueda(motivo)
      } else {
        console.log('🔄 Reconectando...')
        setTimeout(iniciar, 2000)
      }
    }
  })

  sock.ev.on('group-participants.update', (ev) => {
    tratarEntradaBot(sock, ev).catch((e) => registrarErro('Erro na apresentação', e))
    tratarEntradaNoGrupo(sock, ev).catch((e) => registrarErro('Erro nas boas-vindas', e))
  })

  // grupo criado já com o bot dentro
  sock.ev.on('groups.upsert', (grupos) => {
    tratarGrupoNovo(sock, grupos).catch((e) => registrarErro('Erro na apresentação (grupo novo)', e))
  })

  const SEM_EXCLAMACAO = new Set(['menu', 'forca', 'quiz', 'bandeira', 'embaralhada', 'adedonha', 'eununca', 'vd', 'ranking', 'campeonato', 'assinar', 'fig', 'figurinha', 'figsom'])
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const m of messages) {
      try {
        if (!m.message || m.key.fromMe) continue
        const jid = m.key.remoteJid
        if (!jid) continue
        if (jid.endsWith('@g.us')) await apresentarSeNovo(sock, jid).catch(() => {}) // plano B da apresentação
        let texto = pegarTexto(m)
        // quem esquece o "!": "menu", "forca", "quiz"... sozinhos na mensagem também funcionam (fora de jogo)
        if (texto && jid.endsWith('@g.us') && !texto.startsWith(PREFIXO) && !jogoAtivo(jid) && !vdAtivo(jid)) {
          const palavra = texto.trim().toLowerCase()
          if (SEM_EXCLAMACAO.has(palavra)) texto = PREFIXO + palavra
        }
        // privado de quem não é o dono: resposta automática para interessados (texto, áudio, foto...)
        if (!jid.endsWith('@g.us') && !ehDono(m)) {
          await tratarPrivado(sock, m).catch((e) => registrarErro('Erro na resposta do privado', e))
          continue
        }
        if (!texto) {
          if (jid.endsWith('@g.us')) await tratarSemTexto(sock, m) // figurinha/foto/áudio como resposta no verdade ou desafio
          continue
        }
        if (!jid.endsWith('@g.us')) { // no privado, só o dono usa comandos
          if (ehDono(m)) await tratarAssinatura(sock, m, texto)
          continue
        }
        if (await tratarAssinatura(sock, m, texto)) continue
        if (await tratarExtras(sock, m, texto)) continue
        await tratarMensagem(sock, m, texto)
      } catch (e) {
        console.error('Erro ao tratar mensagem:', e)
        try { fs.appendFileSync('erros.log', `${new Date().toLocaleString('pt-BR')} - Erro ao tratar mensagem: ${e?.message || e}\n`) } catch {}
      }
    }
  })
}

// reinicia sozinho quando algum arquivo do bot for atualizado
for (const arq of ['jogos.js', 'extras.js', 'dados.js', 'config.js', 'index.js', 'licencas.js', 'assinatura.js', 'reserva.js', 'figsom.js']) {
  fs.watchFile(arq, { interval: 3000 }, (atual, antigo) => {
    if (atual.mtimeMs !== antigo.mtimeMs) {
      console.log(`♻️ ${arq} foi atualizado. Reiniciando o bot...`)
      status('REINICIANDO (arquivo atualizado)')
      setTimeout(() => process.exit(0), 1500)
    }
  })
}

status('INICIANDO')
iniciar()
