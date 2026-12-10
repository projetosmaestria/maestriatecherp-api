# XKEYchat no SAX Web

WhatsApp oficial da Xkey (plataforma FlwChat, <https://flwchat.readme.io/>). Para o usuário o nome é sempre **XKEYchat**.
A tabela de configuração do SAX desktop se chama `integracao_helena` e as colunas `HELENA_ID`, `CARTEIRA_HELENA_ID`,
`USUARIO_HELENA_*`, `EQUIPE_HELENA_*`, `CHATBOT_HELENA_*` são do desktop: o SAX Web só as lê/grava por dentro
(`services/integracao/`) e nunca mostra esse nome.

Decisões de 14/11/2026. A PlugZap foi removida do SAX Web: tudo o que ia por ela passa pelo XKEYchat.

## Peças

| Peça | Arquivo |
|---|---|
| Cliente HTTP (Bearer, limitador, 429, arquivo, contatos, canais, modelos, equipes, atendentes, robôs, carteiras) | `services/integracao/xkeychat.js` |
| Fila de envios (opt-out, contato, repetição, pendências, webhook de situação) | `services/integracao/xkeychat_fila.js` |
| Cobrança (montagem das mensagens e cobrança automática) | `services/integracao/xkeychat_cobranca.js` |
| Rotinas agendadas (fila a cada minuto, cobrança automática a cada 5 min) | `services/integracao/xkeychat_cron.js` |
| Campos dos cadastros (opt-out, atendente/carteira, equipe) | `services/integracao/xkeychat_vinculos.js` |
| Rotas `/xkeychat/*` | `routes/integracao/xkeychat.js`, `controllers/integracao/xkeychat.js`, `controllers/integracao/xkeychat_cobranca.js` |
| Catálogo de colunas e filtro avançado dos envios | `controllers/integracao/xkeychat_filtros.js` |
| Webhook (`POST /whatsapp/xkeychat/webhook/:chave`) | `controllers/integracao/xkeychat_webhook.js` |
| Simulador (demo e testes) | `demo/xkeychat_simulado.js` |
| Banco | `scripts_banco/script_xkeychat.sql` (+ `versao_sax/script_xkeychat.sql`) |
| Telas | `saxweb3.0`: Parâmetros > Integrações > XKEYchat (`param/integracoes/xkeychat`) e Envios do XKEYchat (`param/integracoes/xkeychat/envios`) |

## Variáveis de ambiente (API)

| Variável | Efeito |
|---|---|
| `XKEYCHAT_LIBERADO=S` | Libera chamadas a endereço que não seja local (127.0.0.1/localhost). **Sem ela nenhuma chamada sai da máquina**: os envios ficam na fila (situação "Na fila", erro "chamadas desligadas") e voltam a ser tentados a cada 10 min. Não existe conta de teste do XKEYchat: desenvolvimento e demo usam o simulador. |
| `XKEYCHAT_AGENDADO=S` | Liga as rotinas agendadas (fila a cada minuto e cobrança automática a cada 5 minutos). Nunca roda com `demo/sem-cron.js`. Com várias empresas, vale para os CNPJs de `ROTINAS_EMPRESAS`. Sem ela, a fila só anda quando alguém envia (o envio dispara a fila na hora) e a cobrança automática só pelo "Executar agora". |
| `XKEYCHAT_LIMITE_5MIN` / `XKEYCHAT_LIMITE_5S` | Limites por conta (padrão 1.000 a cada 5 minutos e 200 a cada 5 segundos, como a documentação). |
| `XKEYCHAT_ESPERA_MAXIMA_MS` | Quanto o envio espera a vez no limitador antes de voltar para a fila (padrão 8000). |

As variáveis `PLUGZAPI_*` deixaram de existir (podem ser apagadas do `.env` dos servidores).

## Regras do envio

- **Fila única** (`xkeychat_envio`): toda mensagem entra como "Na fila" e é enviada sem esperar a tela
  (`POST /chat/v1/message/send`, assíncrono). A situação vem pelo webhook (`MESSAGE_UPDATED`/`MESSAGE_SENT`):
  Enviada → Entregue → Lida, ou Falhou. O botão "Atualizar situação" consulta `GET /chat/v1/message/{id}/status`.
- **Repetição**: rede, tempo esgotado e 5xx → de novo em 10, 20, 40 e 80 minutos; depois Falhou. 429 (do XKEYchat ou
  do limitador) → volta para a fila depois do `Retry-After`, sem contar tentativa. Outros 4xx → Falhou na hora.
- **Falhou** vira pendência em Pendências de integração (`API = 'XKEYCHAT'`, `VALOR = 'E<id do envio>'`), apagada quando
  o reenvio dá certo. Reenviar/cancelar: tela de envios (1032.04).
- **Empresa certa**: a do documento (título, nota, pedido, link). O desktop usava a primeira empresa ativa.
- **Opt-out**: cliente com "Não receber mensagens por WhatsApp" (`cad_clie.NAO_RECEBER_WHATSAPP = 'S'`) não recebe nada
  (manual ou automático): o envio fica "Bloqueada" com o motivo e a tela avisa. Conferido de novo na hora de enviar.
- **Contato**: criado sempre (o desktop só criava com o "nome do contato" preenchido — por isso `cad_clie.HELENA_ID`
  estava vazio em todas as bases com uso). Nome pelo modelo da integração (`»A1/»A2/»A3` cliente, `»B1/»B2/»B3` título) ou
  o nome do cliente; carteira do vendedor (`cad_vend.CARTEIRA_HELENA_ID`); id gravado em `cad_clie.HELENA_ID`.
- **Atendente**: o escolhido, senão o do vendedor (`cad_vend.HELENA_ID`), senão o padrão da regra (o desktop mandava o
  do vendedor mesmo com outro escolhido). Robô: `botId` **e** `botKey` (o desktop manda `botId` e funciona; a
  documentação traz `botKey`) + `options.enableBot`.
- **Telefone**: só celular/telefone brasileiro válido (55 + DDD + número; tira o 0 depois do DDD, como o desktop).
- **Modelos aprovados** (`WHATSAPP_OFICIAL` e `WHATSAPP_MODELO_MENSAGEM`): `templateId` + variáveis
  (`WHATSAPP_OFICIAL_VARIAVEIS` com os marcadores da carta `»XX`), canal do modelo (`WHATSAPP_OFICIAL_CHANNEL_ID`) e
  boleto anexo quando `WHATSAPP_OFICIAL_ANEXO = DOCUMENTO_BOLETO`. Texto + arquivo sem modelo saem em duas mensagens.
- Autorização: `Bearer <token>` (o desktop manda o token sem "Bearer"; a web manda com, e funciona na base tele).

## Onde o SAX Web envia

| Ponto | Como |
|---|---|
| Cobranças: carta e boleto, um ou vários títulos | `POST /cobranca/carta/enviar` e `/cobranca/boleto/enviar` com `canal: whatsapp` |
| Cobrança automática | regras de `parametros_cobranca_automatica` (abaixo) |
| Pedido/orçamento em PDF | `GET /pedido/imprimir/:id/:config?whatsapp=true` (antes PlugZap) |
| NF-e (XML) | `POST /faturamentos/:id/whatsapp` (o DANFE não tem gerador no SAX Web e continua no desktop) |
| Link de pagamento | `POST /link_pagamento/:id/enviar` (agora pela fila) |
| Mensagem com anexos para vários clientes / aniversariantes | `POST /xkeychat/mensagem` (tela de Aniversariantes: "WhatsApp aos marcados") |
| Confirmação de faturamento de entrada (app) | `services/financeiro/whatsapp_aprovacao.js` (envio direto, como antes) |

## Cobrança automática e a trava do desktop

O serviço de cobrança do desktop roda no ServiceIntegracao da Xkey e **não foi alterado**. A trava usa o que ele já faz
(`_Shared/objetos/uCobrancaAutomatica.pas`): `if parametro.Ativo <> 'S' then continue` — regra inativa é pulada.

- Ao ligar a cobrança automática **no SAX Web** para uma empresa (tela XKEYchat > Cobrança automática, 1032.06), as
  regras de WhatsApp dessa empresa (a empresa é a do modelo de carta da regra; regras de e-mail e de cartório ficam com o
  desktop) passam a `ATIVO = 'N'` e a situação de verdade vai para a coluna nova `SAXWEB_ATIVO`. Ao desligar, `ATIVO`
  volta ao valor de `SAXWEB_ATIVO` e `SAXWEB_ATIVO` fica nulo.
- A cada execução a web confere de novo: regra reativada ou criada no desktop é assumida (`SAXWEB_ATIVO` recebe o
  `ATIVO` e `ATIVO` volta a `'N'`).
- **Risco** (e por que não duplica): entre alguém reativar a regra no desktop e a próxima execução da web, o desktop
  pode enviar. Mesmo assim o título não é cobrado duas vezes no dia pela mesma regra: a web grava
  `cobranca_conta_receber` com a mesma `DESCRICAO_PARAMETRO_COBRANCA` ("Dias: N CONDIÇÃO Carta de Cobrança: ID") que o
  desktop confere antes de enviar, e também confere as dele. Os valores `API_ENVIO_WHATSAPP = 'NENHUM'` e o
  `COBRANCA_AUTOMATICA_ATIVA` de `parametros` **não servem** de trava: o primeiro cai no envio antigo (V1) e marca o
  título como cobrado; o segundo vale para todas as empresas.
- O desktop pegava títulos de **todas** as empresas com a regra de uma; a web só os da empresa da regra.
- Uma execução por dia, dentro do horário da empresa (`xkeychat_configuracao`), uma por vez (`xkeychat_trava`), só com
  `XKEYCHAT_AGENDADO=S`; "Executar agora" ignora o horário e o "uma vez por dia".
- Registros que o desktop também grava: `cobranca_conta_receber` (ENVIO_ID novo, `DATA_ENVIADO` quando o XKEYchat aceita)
  e `ct_receb_envios` (AGUARDANDO → ENVIADO).
- Ainda no desktop: RTSolution (negativados/protestados), cartório, regras de e-mail, `ENVIAR_MSG_CADA_DIAS`,
  `TEMPO_ENVIO` (pausa entre mensagens — a web usa o limitador) e `CHAT_ABERTO`/`OPERADOR_XKEYCHAT` (XKEYchat V1).

## Finalizar o atendimento depois da cobrança (chamado 52430)

Cada mensagem da cobrança abre um atendimento no XKEYchat (ou entra no que está aberto) e ninguém o concluía. A regra
da cobrança automática tem a opção **"Finalizar o atendimento no XKEYchat após o envio"** (coluna
`parametros_cobranca_automatica.FINALIZAR_ATENDIMENTO`, S/N, padrão N; `scripts_banco/script_xkeychat_finalizar_atendimento.sql`),
no desktop (Parâmetros do sistema > Financeiro > Cobrança Automática, com o XKEYchat oficial) e na web (XKEYchat >
Cobrança automática). Decisões aprovadas em 10/12/2026:

- Depois da **última** mensagem do título (texto + boleto saem em duas), conclui o atendimento com
  `PUT /chat/v1/session/{id}/complete` `{ reactivateOnNewMessage: false, stopBotInExecution: true, csatSurveyRule: "NEVER" }`:
  sem pesquisa de satisfação; a resposta do cliente abre um atendimento novo.
- Antes confere o atendimento (`GET /chat/v2/session/{id}`) e **não conclui**: o que já estava aberto antes do envio
  (começou mais de 5 minutos antes da primeira mensagem, pelo relógio do XKEYchat) e aquele em que o cliente já escreveu
  (`lastMessageIn` depois do início). Concluído antes: nada a fazer.
- **Regra com robô (chatbot)**: a opção fica desligada (concluir interromperia o robô); a API e o desktop gravam `N`.
- Falha ao concluir não desfaz o envio nem a marcação do título como cobrado.
- **Desktop** (`uIntegracaoHelena.finalizarAtendimento`, chamado em `FuncoesFinanceiro.enviarBoletoWhatsAppHelena`):
  o envio é `send-sync`, que devolve o atendimento na hora; o motivo de não concluir vai para o log (`doSaveLog`).
  Vale para o serviço de cobrança (`uCobrancaAutomatica` e `ServiceIntegracao/CobrancaWhatsApp.pas`).
- **SAX Web** (`xkeychat_fila.finalizarSePreciso`): o resultado fica em `xkeychat_envio.FINALIZACAO` ("Finalizado",
  "Não finalizado: motivo", "Fica para a última mensagem do envio."), na coluna "Atendimento" e no detalhe da tela de
  envios. Sem o atendimento na resposta do envio (assíncrono) ou com o XKEYchat indisponível/429, tenta de novo quando o
  webhook traz a situação (ou no "Atualizar situação").
- Simulador: um atendimento aberto por telefone; `POST /_simulador/sessao { to, minutosAtras, clienteEscreveu }` e
  `POST /_simulador/resposta { to }` para os casos de não concluir.

## Como migrar uma base

1. Aplicar `scripts_banco/script_xkeychat.sql` (ou a versão do desktop pela `versao_script_sax`).
2. Conferir em Parâmetros > Integrações > XKEYchat: endereço, token ("Testar conexão"), canal padrão, nome do contato.
3. Cadastrar no XKEYchat (Ajustes > Integrações > Webhooks) o endereço mostrado na tela, com os eventos
   `MESSAGE_UPDATED`, `MESSAGE_SENT` e `MESSAGE_RECEIVED`.
4. Atendente e carteira nos colaboradores (vendedores) e equipe nos departamentos.
5. No servidor da API: `XKEYCHAT_LIBERADO=S` e `XKEYCHAT_AGENDADO=S`.
6. Ligar "Cobrança automática pelo SAX Web" na tela (desliga o envio do desktop para as regras de WhatsApp da empresa).
   Para voltar, desligar ali: as regras voltam ao desktop como estavam.

Bases piloto sugeridas: titanium ou zampar2015. Bases com XKEYchat v1/V2: ficam na Loja como "descontinuadas" (sem
migração automática; as três passam para o oficial).

## Simulador

`node demo/xkeychat_simulado.js [porta]` (padrão 3097; o `demo/subir.sh` sobe junto). Token `token-ficticio-xkeychat`.
Telefone terminado em `0000` → FAILED pelo webhook. Controle: `POST /_simulador/config { falhar429, falhar500, demorarMs,
falharEnvio, webhook }`, `POST /_simulador/evento { id, status }`, `GET /_simulador/estado`. Dados do demo:
`demo/dados/xkeychat.js`.

## Testes

`npx jest test/geral/xkeychat_cliente.test.js test/geral/xkeychat_fila.test.js test/geral/xkeychat_cobranca.test.js`
(simulador local, banco falso; nunca chama o XKEYchat de verdade).
