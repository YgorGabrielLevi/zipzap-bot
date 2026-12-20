# Levar o ZipZap para a nuvem (Oracle, grátis)

Tempo total: uns 30 a 40 minutos. O bot fica fora do ar só uns 5 minutos, no passo 6.

Os arquivos que você vai usar já estão no PC, na pasta **Área de Trabalho → bot-jogos → nuvem**.

---

## 1. Criar a conta na Oracle (10 min)
1. Entre em **oracle.com/cloud/free** e clique em **Start for free**.
2. Preencha nome, e-mail e país (**Brazil**).
3. Em **Home Region**, escolha **Brazil East (Sao Paulo)**. ⚠️ Isso não pode ser mudado depois.
4. Confirme o e-mail, crie a senha e cadastre o cartão. É só verificação: a Oracle faz uma cobrança pequena de teste e devolve.
5. Espere a conta ficar pronta (chega um e-mail, às vezes leva alguns minutos).

## 2. Deixar a conta segura contra desligamento (3 min)
1. No painel da Oracle, abra o menu ☰ → **Billing & Cost Management** → **Upgrade and Manage Payment**.
2. Clique em **Upgrade your account** → **Pay As You Go**. Continua **grátis** enquanto ficar dentro do limite grátis, e a Oracle deixa de desligar a máquina por "ociosidade".
3. Menu ☰ → **Billing & Cost Management** → **Budgets** → **Create Budget**:
   - Name: `alerta`, Budget amount: **1** (dólar), e o seu e-mail no alerta.
   - Assim você recebe um e-mail se algum dia aparecer qualquer custo.

## 3. Criar a máquina (10 min)
1. Menu ☰ → **Compute** → **Instances** → **Create instance**.
2. **Name:** `zipzap`
3. **Image and shape** → **Edit**:
   - **Change image** → **Canonical Ubuntu** → **24.04** → Select.
   - **Change shape** → **Ampere** → **VM.Standard.A1.Flex** → **1 OCPU** e **6 GB** de memória → Select.
     (O limite grátis é 2 OCPU e 12 GB. Com 1 e 6, sobra.)
4. **Networking:** deixe como está (cria a rede e um **IP público** automaticamente).
5. **Add SSH keys:** marque **Generate a key pair for me** e clique em **Save private key**.
   - Salve o arquivo na pasta **bot-jogos → nuvem** e renomeie para **`chave.key`**.
6. **Boot volume:** deixe como está.
7. Clique em **Create**. Espere ficar verde (**RUNNING**) e copie o **Public IP address**.

> Se aparecer **"Out of capacity"**, tente de novo em alguns minutos, ou troque o **Availability Domain** na tela de criação. É comum na Oracle.

## 4. Instalar o bot na máquina (5 min)
1. Na pasta **bot-jogos → nuvem**, dê dois cliques em **`1-preparar-nuvem.bat`**.
2. Cole o **IP público** quando pedir.
3. Se perguntar sobre "fingerprint" ou "continue connecting", digite **yes** e aperte ENTER.
4. No meio da instalação, ele vai mostrar uma **chave** e um link do GitHub:
   - Abra o link, em **Title** escreva `nuvem`, cole a chave em **Key**, **não** marque "Allow write access" e clique em **Add key**.
   - Volte para a janela e aperte ENTER.
5. Espere aparecer **"✅ Instalação pronta."**

## 5. Desligar o bot do PC
Feche a **janela preta do bot** no PC.

## 6. Levar a sessão e os dados e ligar na nuvem (2 min)
1. Dê dois cliques em **`2-enviar-dados-e-ligar.bat`**.
2. Ele envia a sessão do WhatsApp, a chave do Mercado Pago e os dados (assinaturas, ranking, grupos), liga o bot na nuvem e mostra o status.
3. O esperado é **"CONECTADO"**.
   - Se aparecer **"CODIGO DE PAREAMENTO: XXXX-XXXX"**: no celular do bot, vá em **WhatsApp → Aparelhos conectados → Conectar aparelho → Conectar com número de telefone** e digite o código.

## 7. Conferir
- Mande `!menu` num grupo e veja se o bot responde.
- Quando quiser ver como o bot está: **`3-ver-status.bat`**.

---

## Como fica depois
- O bot roda **24h na nuvem**, religa sozinho se travar e liga junto quando a máquina reiniciar.
- **Atualizações:** o Claude atualiza o GitHub e a máquina baixa sozinha em até 3 minutos.
- O `iniciar.bat` do PC fica desativado (renomeado para `iniciar-no-PC.bat.desativado`), para não rodar duas vezes por engano.
- **Para voltar a rodar no PC** (emergência): renomeie de volta para `iniciar.bat`. Antes, é preciso desligar o bot na nuvem.
