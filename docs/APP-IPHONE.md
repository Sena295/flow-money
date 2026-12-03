# Flux como aplicativo no iPhone

O Flux é um **PWA**: o mesmo site online (https://your-app.vercel.app), instalado na tela inicial. Abre em tela cheia, com ícone e
tela de abertura próprios, sem a barra do Safari, e atualiza sozinho quando o site é atualizado. Não usa App Store nem conta de
desenvolvedor da Apple.

## Instalar (uma vez)
1. No iPhone, abra https://your-app.vercel.app no **Safari** (precisa ser o Safari).
2. Toque em **Compartilhar** (quadrado com seta para cima) > **Adicionar à Tela de Início** > **Adicionar**.
3. Abra pelo ícone **Flux** e entre com seu e-mail e senha (o app instalado tem login próprio, separado do Safari).

## O que ele faz como app
- Tela cheia, barra de abas embaixo, respeita a barra de status e o "notch".
- Botão **+** para lançar gasto/entrada e **ler comprovante pela câmera/galeria**.
- Abre mesmo com sinal ruim (a "casca" do app fica guardada); os dados financeiros **nunca** ficam guardados no aparelho:
  vêm sempre do servidor, criptografados.
- Atualização: ao abrir com internet, pega a versão nova. Se algo parecer antigo, feche o app por completo e abra de novo.

## Aplicativo nativo (Xcode) no futuro?
Compilar um app nativo para iOS exige um **Mac com Xcode** (ou um serviço de build na nuvem) e um Apple ID: instalar só no seu
aparelho funciona, mas com Apple ID gratuito o app expira a cada 7 dias (conta de desenvolvedor paga: 1 ano). O caminho seria
empacotar este mesmo site com Capacitor. Hoje o PWA entrega o mesmo uso diário sem essas limitações.

## Arquivos
`frontend/public/manifest.webmanifest`, `frontend/public/sw.js` (servido em `/app-sw`), `frontend/public/icons/*` (ícones e telas
de abertura para 10 modelos de iPhone), metas Apple em `frontend/index.html`.
