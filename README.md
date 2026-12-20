# ZipZap 🎲

Bot de jogos e figurinhas para grupos de WhatsApp, feito em Node.js.

Começou como projeto de estudo e virou um pequeno produto: em uma semana de divulgação (dez/2026) o bot entrou em 10 grupos, 3 ativaram o plano Premium e saiu o primeiro pagamento por Pix.

> Projeto encerrado. O código fica aqui como portfólio.

## O que ele faz
- **Jogos com ranking e campeonato:** forca, quiz, adedonha, palavra embaralhada e adivinhe o número
- **Brincadeiras:** eu nunca, verdade ou desafio e sorteio
- **Figurinhas:** transforma foto ou vídeo em figurinha com `!fig`
- **Ferramentas para admins (Premium):** marcar todos, lembretes, anti-link e mensagem de boas-vindas

## Assinatura e pagamento
- Plano grátis com limite diário de jogos e figurinhas por grupo
- Premium por grupo, com Pix gerado e confirmado automaticamente pela API do Mercado Pago (`!assinar`)
- Códigos de ativação (`!ativar CODIGO`) e sistema de indicação que dá dias grátis
- A licença fica presa ao grupo, não ao número do bot, para o serviço continuar se o número mudar

## Tecnologias
- Node.js 20+ (ES Modules)
- [Baileys](https://github.com/WhiskeySockets/Baileys) para a conexão com o WhatsApp
- API de pagamentos do Mercado Pago (Pix)
- sharp e ffmpeg para gerar figurinhas
- Servidor Linux na nuvem com pm2 e scripts de deploy (pasta `deploy/`)

## Estrutura
| Arquivo | O que faz |
|---|---|
| `index.js` | Conexão com o WhatsApp e roteamento das mensagens |
| `jogos.js` | Jogos, ranking e campeonato |
| `dados.js` | Conteúdo dos jogos (palavras, perguntas, frases) |
| `extras.js` | Figurinhas, `!todos`, lembretes, anti-link e boas-vindas |
| `assinatura.js` | Pix, licenças, modo grátis e indicação |
| `licencas.js` | Controle das licenças por grupo |
| `reserva.js` | Plano contra banimento (grupos e convites salvos) |
| `deploy/` | Scripts para instalar e atualizar o bot num servidor |

## Como rodar
```bash
npm install
npm start
```
1. Preencha `config.js` com o número do bot e o seu número de dono.
2. Crie um arquivo `mercadopago-token.txt` com o token da sua conta do Mercado Pago (ele não vai para o repositório).
3. Conecte o WhatsApp pelo código de pareamento ou QR Code que aparece no terminal.

Dados de clientes, sessão do WhatsApp e chaves ficam fora do repositório (veja o `.gitignore`).

## O que eu aprendi
- Integrar uma API de pagamentos e tratar a confirmação do Pix
- Guardar estado (licenças, rankings, códigos) e lidar com quedas de conexão
- Colocar um serviço no ar num servidor e manter ele funcionando
- Atender quem usa o produto: comandos simples, mensagens claras e suporte a quem assinou
