// Configurações do bot

// Número do WhatsApp do bot (com DDI 55 e DDD, só números).
// Deixe vazio ('') se preferir conectar escaneando o QR Code.
export const NUMERO_DO_BOT = '' // ex.: '5521999999999'

// Seu número pessoal (dono do bot). Só ele pode gerar códigos, liberar grupos e ver vendas.
export const NUMERO_DO_DONO = '' // ex.: '5521999999999'

// Número reserva (outro chip). Ele aparece no menu para os clientes salvarem.
// Deixe '' enquanto não tiver o segundo chip.
export const NUMERO_RESERVA = ''

// Símbolo que começa os comandos (ex.: !menu)
export const PREFIXO = '!'

// Tempos dos jogos (em segundos)
export const TEMPO_QUIZ = 30
export const TEMPO_ADEDONHA = 90
export const TEMPO_EMBARALHADA = 60
export const TEMPO_NUMERO = 120

// ---------- Assinatura ----------
export const PRECO_ASSINATURA = 4.90 // em reais
export const DIAS_ASSINATURA = 30

// Indicação: grupo indicado ganha dias de teste; quem indicou ganha bônus quando o indicado paga
export const DIAS_TESTE_INDICADO = 3
export const DIAS_BONUS_INDICACAO = 30
export const NOME_DO_PRODUTO = 'ZipZap'

// Limites do modo grátis (por grupo, por dia)
export const LIMITE_GRATIS_JOGOS = 5 // partidas de forca/quiz/adedonha
export const LIMITE_GRATIS_FIGURINHAS = 3

// O Access Token do Mercado Pago (e o e-mail de contato) ficam no arquivo mercadopago-token.txt.
