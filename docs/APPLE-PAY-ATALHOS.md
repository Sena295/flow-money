# Apple Pay / Carteira → Flux (pop-up: rápido, digitar ou falar)

Ao pagar com a Carteira, o iPhone abre um pop-up: **Rápido**, **Digitar** ou **Falar**. Se você der um mini contexto
("almoço com a Maria e o João, rachamos em 3"), a **IA do Flux interpreta**: categoria, o que foi, em qual conta saiu, se foi
dividido (registra só a sua parte) e uma nota. Depois o iPhone mostra o que o Flux entendeu e você confirma ou **desfaz**.

## O que o Flux faz com o que você diz (já pronto)
| Você diz | O Flux registra |
|---|---|
| (nada, modo Rápido) | categoria = a que já usou nessa loja; loja nova: a IA sugere pelo nome |
| "gasolina do carro" | categoria Combustível, descrição "Gasolina do carro (POSTO SHELL)" |
| "almoço, rachamos em 3" | Restaurante, **R$ 30,00 = sua parte de R$ 90,00 ÷ 3** (o total fica anotado) |
| "café da manhã, paguei com o VR" | desconta da conta **VR** (a conta citada vale mais que o cartão) |
| "presente da Ana, aniversário" | Presentes, nota "aniversário" |

Também: o mesmo gasto repetido em 90 s conta uma vez; tudo fica marcado como `apple-pay` (Configurações → Últimos registros);
o Telegram avisa cada registro; o botão **Desfazer** apaga o último e devolve o saldo da conta.

## Já tem o atalho montado? Só troque o endereço (mudança para a nuvem)
O Flux saiu do PC e agora fica 24 h em **https://your-app.vercel.app**. A **chave continua a mesma**; só o endereço muda.

**Pelo prompt (mais rápido):** Flux → Configurações → Apple Pay → **Copiar prompt para editar o atalho existente** → cole na
Apple Intelligence / Siri / Atalhos. Depois confira os 3 endereços abaixo.

**Na mão (2 minutos):** app Atalhos →
1. aba **Automação** → automação **Transação** → nas ações **Obter Conteúdo do URL**, troque `https://flow.example.com` por
   `https://your-app.vercel.app` (fica `.../api/shortcuts/payment` e, no Desfazer, `.../api/shortcuts/undo`);
2. aba **Atalhos** → **Registrar no Flux** → **Obter Conteúdo do URL** → `https://your-app.vercel.app/api/shortcuts/note`.

Teste: rode a automação pelo ▶ (sem pagar): a resposta **"Não entendi o valor do pagamento"** prova que endereço e chave estão certos.

## Passo a passo no iPhone

### Parte A: gerar a chave (1 minuto)
1. No Flux (Safari ou app): **Configurações → Apple Pay (Atalhos) → Gerar chave do atalho → Copiar**.
2. Cole a chave numa nota do iPhone por enquanto. Ela aparece só uma vez. Se perder, gere outra (a antiga morre).

### Parte B: criar a automação
App **Atalhos** → aba **Automação** → **+** → **Transação** (gatilho da Carteira) → escolha os **cartões** → deixe todas as
categorias de comerciante → **Avançar** → **Adicionar Ação**. Monte nesta ordem:

**1) Menu do pop-up**
- Ação **Escolher do Menu**. Em *Prompt*: `Como documentar?` e defina 3 itens: `Rápido`, `Digitar`, `Falar`.
  - Em **Rápido**: ação **Texto** (deixe vazio) → **Definir Variável** chamada `Contexto`.
  - Em **Digitar**: ação **Pedir Entrada** (tipo Texto, pergunta `O que foi?`) → **Definir Variável** `Contexto`.
  - Em **Falar**: ação **Ditar Texto** (Idioma: *Português (Brasil)*; Parar de Escutar: *Após uma Pausa*) → **Definir Variável** `Contexto`.

**2) Enviar ao Flux** (depois do menu, fora dos ramos)
- Ação **Obter Conteúdo do URL**
  - URL: `https://your-app.vercel.app/api/shortcuts/payment`
  - Método: **POST**
  - Cabeçalhos: `X-Flux-Key` = *sua chave* e `Content-Type` = `application/json`
  - Corpo da Solicitação: **JSON**. Adicione 4 campos do tipo *Texto*:
    | campo | valor (toque no campo e escolha a variável) |
    |---|---|
    | `merchant` | **Entrada de Atalho** → *Comerciante* |
    | `amount` | **Entrada de Atalho** → *Valor* |
    | `card` | **Entrada de Atalho** → *Cartão ou Passe* |
    | `context` | variável **Contexto** |

**3) Mostrar o que o Flux entendeu**
- **Obter Valor do Dicionário** → chave `mensagem` → **Definir Variável** `Mensagem`.
- **Obter Valor do Dicionário** (do mesmo resultado do passo 2) → chave `id` → **Definir Variável** `Id`.
- **Escolher do Menu** com *Prompt* = variável `Mensagem` e 2 itens: `Está certo` e `Desfazer`.
  - Em **Está certo**: ação **Nenhuma Ação** (ou deixe vazio).
  - Em **Desfazer**: **Obter Conteúdo do URL** → URL `https://your-app.vercel.app/api/shortcuts/undo`, POST, mesmos
    2 cabeçalhos, Corpo JSON com 1 campo Texto `id` = variável `Id` → depois **Mostrar Notificação** com a resposta.
  (Recomendo manter esse passo nas primeiras semanas, para ver como a IA entende. Depois pode trocar por só **Mostrar Notificação** com `Mensagem`.)

**4) Rodar sem perguntar:** **Avançar** → desligue *Perguntar antes de executar* (fica **Executar Imediatamente**) → **OK**.
Ative as notificações do app Atalhos em Ajustes do iPhone.

### Alternativa: deixar a Apple Intelligence montar (iOS 26/27)
Se o seu iPhone deixa o Siri / a Apple Intelligence / o campo de criar atalhos montar a automação a partir de uma descrição,
copie o texto abaixo (também há um botão **Copiar prompt** em Flux → Configurações → Apple Pay) e cole. Eu não consigo confirmar o que o
seu iOS faz sozinho, então **confira o resultado** com a lista logo depois do texto.

**Importante: a chave NÃO vai no texto** (ele passa por um modelo da Apple). Deixe `COLE_A_CHAVE_AQUI` e troque na mão depois.

```text
Crie uma automação pessoal no app Atalhos com o gatilho "Transação" (Carteira / Apple Pay), para todos os meus cartões e qualquer comerciante, configurada para "Executar Imediatamente" (sem perguntar antes). Use exatamente estas ações, nesta ordem:

1. "Escolher do Menu" com o prompt "Como documentar?" e três opções: "Rápido", "Digitar", "Falar".
   - Opção "Rápido": ação "Texto" vazia e "Definir Variável" chamada Contexto com esse texto vazio.
   - Opção "Digitar": "Pedir Entrada" do tipo Texto com a pergunta "O que foi?" e "Definir Variável" Contexto com a resposta.
   - Opção "Falar": "Ditar Texto" em Português (Brasil), parando após uma pausa, e "Definir Variável" Contexto com o texto ditado.

2. Depois do menu: "Obter Conteúdo do URL" em https://your-app.vercel.app/api/shortcuts/payment com método POST, dois cabeçalhos (X-Flux-Key com o valor COLE_A_CHAVE_AQUI e Content-Type com o valor application/json) e corpo JSON com quatro campos, todos do tipo Texto: merchant = o Comerciante da transação; amount = o Valor da transação; card = o Cartão ou Passe da transação; context = a variável Contexto.

3. "Obter Valor do Dicionário" do resultado, chave "mensagem", e "Definir Variável" Mensagem. Depois "Obter Valor do Dicionário" do mesmo resultado, chave "id", e "Definir Variável" Id.

4. "Escolher do Menu" cujo prompt é a variável Mensagem, com duas opções: "Está certo" (sem ações) e "Desfazer".
   - Em "Desfazer": "Obter Conteúdo do URL" em https://your-app.vercel.app/api/shortcuts/undo com método POST, os mesmos dois cabeçalhos e corpo JSON com um campo id (Texto) igual à variável Id; depois "Mostrar Notificação" com o texto "Gasto desfeito".

Não adicione nenhuma outra ação. Deixe o valor do cabeçalho X-Flux-Key exatamente como COLE_A_CHAVE_AQUI, eu colo a chave depois.
```

**Conferência depois que o iPhone montar** (modelos de IA costumam errar estes pontos):
1. O gatilho é mesmo **Transação** e está em **Executar Imediatamente**.
2. Nos dois "Obter Conteúdo do URL": método **POST**, e os cabeçalhos com os nomes exatos `X-Flux-Key` e `Content-Type`.
3. O corpo é **JSON** (não "Formulário") e os campos `merchant`, `amount`, `card`, `context` apontam para as propriedades da transação
   (Comerciante, Valor, Cartão ou Passe) e para a variável **Contexto**. Se vierem como texto fixo, refaça esse campo escolhendo a variável.
4. O **menu do passo 4** usa a variável Mensagem no prompt e o `id` no Desfazer vem da variável **Id**.
5. Troque `COLE_A_CHAVE_AQUI` pela sua chave (nos dois lugares que têm `X-Flux-Key`).
Depois faça o **teste de conexão** da Parte C.

### Parte C: testar
1. **Teste de conexão (sem pagar):** abra o atalho da automação e toque no ▶. Sem pagamento não há valor, então o Flux deve
   responder **"Não entendi o valor do pagamento"**. Isso prova que o endereço e a chave estão certos (chave errada daria "Chave do
   atalho inválida").
2. **Teste real:** pague algo pequeno com um cartão. O pop-up abre; escolha **Falar** e diga "teste de café". Confira a mensagem
   e toque **Desfazer** (ou **Está certo**). Veja em Configurações → Últimos registros.
3. Se o pop-up não aparecer na hora, abra a notificação do Atalhos que o iOS mostra após o pagamento.

## Atalho "Registrar no Flux" (entradas e gastos por frase, sem Carteira)
Para "recebi um pix de 2 reais", "gastei 1 real no pastelzinho" ou qualquer frase solta. A IA decide se é **gasto** ou **entrada**,
tira valor, descrição, categoria e conta. Atalho comum (não é automação): app Atalhos → **+** → ações:
1. **Ditar Texto** (Português Brasil) → ou **Pedir Entrada** se preferir digitar.
2. **Obter Conteúdo do URL**: `https://your-app.vercel.app/api/shortcuts/note`, POST, cabeçalhos `X-Flux-Key` (a mesma chave) e
   `Content-Type: application/json`, corpo JSON com 1 campo Texto `context` = **Texto Ditado**.
3. **Obter Valor do Dicionário** `mensagem` → **Mostrar Notificação**.
Dê o nome "Registrar no Flux" e use: "E aí Siri, Registrar no Flux", Botão de Ação, ou ícone na Tela de Início.
O botão **Desfazer** também funciona para entradas (mesmo endereço `undo`, com o `id` da resposta).

## Quem fala o quê
- **Voz:** o iPhone transcreve (Ditar Texto) e manda o texto; o Flux nunca recebe áudio.
- **IA:** só vê loja, valor, cartão, categorias/contas e o seu contexto. Se a IA estiver fora do ar (cota), o Flux registra assim mesmo,
  com o seu texto como nota, e usa a categoria já conhecida da loja ou "Outros".

## Avisos
1. **O que a Carteira entrega depende do cartão/emissor.** Faça um pagamento de teste com cada cartão. Sem *Valor*, o Flux
   responde erro e não grava nada (registre depois pelo botão **+**).
2. **Crédito vs. débito:** em cartão de **crédito**, a fatura paga depois será contada de novo como "Fatura do cartão" (dupla contagem).
   Use a automação só nos de débito até eu ajustar o Flux para tratar a fatura como transferência (me diga quais cartões são crédito).
3. **Importação de extratos (PDF):** compras já registradas aqui (`apple-pay`) podem duplicar na importação; dá para filtrar por esse marcador.
4. **A chave só registra gasto e desfaz os últimos 20 do Apple Pay**; não lê seus dados. Perdeu o celular? Revogue em Configurações.
5. **Precisa de internet no momento do pagamento.** Sem sinal, registre depois pelo **+**.
6. **Pix e bancos** não passam pela Carteira: ficam de fora desta automação.
