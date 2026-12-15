# Retrabalhos: termo de entrega

Pedido de 15/12/2026 (sem chamado, melhoria interna): gerar um termo de entrega do item refeito, em PDF, ou, quando o
cliente usa o XKEYchat, pedir o celular do responsável na obra e enviar a ele um pedido de confirmação para responder.

## Decisões aprovadas (15/12/2026)

| # | Decisão |
|---|---|
| 1 | Função nova **1048.09 - Termo de entrega** (gerar, enviar, reenviar, anexar o assinado e confirmar). A 1048.08 já era "Alterar situação" (ramo `tarefa/retrabalho-situacao-permissao`) |
| 2 | Termo só com o retrabalho **Enviado** ou **Resolvido** (422 nas outras situações) |
| 3 | Resposta que começa por SIM (ou ok, confirmo, recebi, "Sim, recebi tudo certo") e não fala de problema (não, mas, faltou, riscado, quebrado...) confirma o termo e passa o retrabalho para **Resolvido** sozinha |
| 4 | **NÃO** ou qualquer outra resposta deixa o termo "Com problema", avisa no sino quem enviou e quem registrou o retrabalho, e o retrabalho continua como está |
| 5 | Confirmação pela **resposta no WhatsApp** (sem link público com assinatura) |
| 6 | Tabela própria `retrabalho_termo`, vários termos por retrabalho (reenvio, outro responsável) |
| 7 | Responsável e celular sugeridos: os do último termo do mesmo pedido (obra); sem ele, o contato do pedido e o celular do cliente |
| 8 | Textos da declaração do PDF e da mensagem do WhatsApp em Parâmetros da empresa (assunto "PPCP: retrabalhos"), com marcadores |
| 9 | Sem o XKEYchat: PDF, ou WhatsApp Web com o texto (sem anexo e sem leitura da resposta: anexar o assinado ou "Marcar como confirmado") |
| 10 | Respostas aceitas por **7 dias**; depois o termo aparece "Sem resposta" e pode ser reenviado |
| 11 | Aplicativo: segunda etapa, entregue em 15/12/2026 (ver "No aplicativo" abaixo) |
| 12 | "Anexar termo assinado" grava o arquivo nas fotos e arquivos do retrabalho e confirma o termo |

## Como funciona

- `services/ppcp/retrabalho_termo.js`: painel (termos + sugestões), validação, PDF (pdfkit, logo e dados da empresa),
  fila do XKEYchat (origem `retrabalho_termo`: primeiro o PDF, depois o texto; `ENVIO_ID` = a mensagem de texto),
  confirmação (anexo ou manual) e a resposta do webhook.
- Webhook (`controllers/integracao/xkeychat_webhook.js`): `MESSAGE_RECEIVED` passa primeiro pelo termo; se não houver termo
  aguardando para a conversa (sessão do envio ou, sem ela, DDD + últimos 8 dígitos do celular), ou se a confirmação de
  faturamento do app ao mesmo contato for mais recente, segue para `whatsapp_aprovacao`. A mensagem é confirmada na API do
  XKEYchat e marcada em `whatsapp_mensagem_processada` (a mesma trava de repetição).
- Situação mostrada (`SQL.termo` em `controllers/ppcp/retrabalho_filtros.js`): N sem termo, G aguardando assinatura,
  A aguardando resposta, C confirmado, D com problema, F falha no envio (envio da fila em FALHA/CANCELADO/BLOQUEADO),
  X sem resposta no prazo. Vale o último termo do retrabalho (coluna, filtro avançado, filtros prontos, prévia).
- Histórico: cada passo grava no histórico do retrabalho (campo "Termo de entrega"); a resolução pela resposta grava a
  mudança de situação com a origem WHATSAPP.
- Exclusão do retrabalho apaga os termos (ON DELETE CASCADE e DELETE explícito no controller).

## No aplicativo

Detalhe do retrabalho > cartão "Termo de entrega" (situação do último termo) > tela do termo
(`lib/screens/ppcp/retrabalhos/termo_retrabalho_screen.dart` no `saxweb-aplicativo`), com as mesmas rotas da web:
lista dos termos com a resposta, PDF (ver/imprimir ou compartilhar pelo aparelho), reenviar pelo XKEYchat, foto do termo
assinado (câmera ou galeria, vai em `POST /retrabalho/termo/:termoId/assinado`) e "Marcar como confirmado"; "Novo termo"
com PDF, XKEYchat (integração ativa) ou, sem ela, o WhatsApp do próprio aparelho (`link_whatsapp` aberto fora do app).
Sem a 1048.09 os botões continuam visíveis e o toque mostra o acesso negado com o caminho. A lista mostra "Termo: <situação>"
nos cartões. Nada mudou na API.

## Teste no demo

`demo/xkeychat_simulado.js`: `POST /_simulador/resposta { to: '5543999112233', text: 'SIM' }` cria a mensagem do contato e
manda o `MESSAGE_RECEIVED` ao webhook da API demo. `demo/dados/retrabalhos.js` deixa um termo confirmado (fachada) e um
aguardando resposta (letreiro).
