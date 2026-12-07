# Inter (077): API de Cobrança (boleto com Pix, v3)

Resumo para o SAX Web, tirado da especificação oficial publicada em https://developers.inter.co/references/cobranca-bolepix
(arquivos originais nesta pasta: `inter_cobranca_bolepix_v3_openapi_2026-12.yaml` e `inter_token_oauth_v2_openapi_2026-12.yaml`,
baixados em 05/12/2026) e conferido com o ACBr público (`ACBrBoletoW_Inter_API.pas` / `ACBrBoletoRet_Inter_API.pas`,
commit 201e3289). Implementação: `services/financeiro/cobranca_bancaria/bancos/inter.js`; simulador `demo/inter_simulado.js`.

## Endereços

| Ambiente | Base | Token |
|---|---|---|
| Produção | `https://cdpj.partners.bancointer.com.br/cobranca/v3` | `https://cdpj.partners.bancointer.com.br/oauth/v2/token` |
| Sandbox | `https://cdpj-sandbox.partners.uatinter.co/cobranca/v3` | `https://cdpj-sandbox.partners.uatinter.co/oauth/v2/token` |

## Autenticação

- OAuth2 `client_credentials` com TLS mútuo: o certificado (`.crt`) e a chave (`.key`) são baixados pela empresa ao criar a
  aplicação no Internet Banking PJ (Soluções para sua empresa > Nova integração), junto com o client_id e o client_secret.
- Escopos: `boleto-cobranca.read boleto-cobranca.write` (a aplicação precisa ter os dois marcados).
- Token válido por 60 minutos; limite de 5 chamadas por minuto no token (o SAX Web guarda o token até 1 min antes de vencer).
- Header `x-conta-corrente` (só números) quando a aplicação tem mais de uma conta.

## Rotas usadas

| Operação | Rota | Observação |
|---|---|---|
| Emitir | `POST /cobrancas` | Devolve só `codigoSolicitacao`: a emissão é assíncrona (a cobrança nasce `EM_PROCESSAMENTO`). Idempotência de 30 min por seuNumero + valor + vencimento + CPF/CNPJ |
| Consultar | `GET /cobrancas/{codigoSolicitacao}` | `{ cobranca, boleto: { nossoNumero, linhaDigitavel, codigoBarras }, pix: { pixCopiaECola, txid } }` |
| Listar | `GET /cobrancas?dataInicial&dataFinal&filtrarDataPor&situacao&paginacao.itensPorPagina&paginacao.paginaAtual` | até 1000 por página; `filtrarDataPor` VENCIMENTO, EMISSAO ou PAGAMENTO (usado na conferência, como o ACBr) |
| Editar | `PATCH /cobrancas/{id}` (`dataVencimento`, `valorNominal`) | 10 por minuto; responde `{ codigoEdicao, status }`, situação em `GET /cobrancas/edicao/{codigoEdicao}` |
| Cancelar | `POST /cobrancas/{id}/cancelar` (`motivoCancelamento` obrigatório) | |
| PDF | `GET /cobrancas/{id}/pdf` | `{ pdf }` em base64 — a "2ª via do banco" |
| Sumário | `GET /cobrancas/sumario?dataInicial&dataFinal` | usado no teste de conexão |
| Webhook | `PUT/GET/DELETE /cobrancas/webhook` (`webhookUrl`, só https) | um por conta; o callback é uma lista de cobranças |

## Situações

`EM_PROCESSAMENTO`, `FALHA_EMISSAO`, `A_RECEBER`, `ATRASADO`, `RECEBIDO`, `MARCADO_RECEBIDO`, `CANCELADO`, `EXPIRADO`, `PROTESTO`.
No SAX Web: `RECEBIDO` = liquidação (valor recebido, juros/desconto pela diferença, sem tarifa por cobrança); `MARCADO_RECEBIDO`,
`CANCELADO` e `EXPIRADO` = baixa; `FALHA_EMISSAO` = rejeitado (o motivo vem em `motivoCancelamento`).

## Corpo da emissão (principais campos)

`seuNumero` (até 15), `valorNominal` (mínimo R$ 2,50), `dataVencimento`, `numDiasAgenda` (0 a 60 dias depois do vencimento até
o cancelamento automático; o SAX Web usa o prazo de baixa do tipo, ou 60), `pagador` (`cpfCnpj`, `tipoPessoa` FISICA/JURIDICA,
`nome`, `endereco`, `numero`, `bairro`, `cidade`, `uf`, `cep`, `email`, `ddd`, `telefone`), `multa` (`PERCENTUAL` + `taxa`), `mora`
(`VALORDIA` + `valor`), `desconto` (`VALORFIXODATAINFORMADA` + `valor` + `quantidadeDias` antes do vencimento), `mensagem.linha1..5`
(78 caracteres) e `formasRecebimento` (`["BOLETO"]` quando o Pix do boleto está desligado).

## Nosso número

Gerado pelo Inter (11 dígitos) e devolvido na consulta depois da emissão. Gravado em `ct_receb.NUM_BLOQUETO` com 11 dígitos.

## A confirmar na homologação

1. Formato do `NUM_BLOQUETO` que o SAX desktop grava para o Inter (para a conferência baixar boletos antigos do desktop).
2. Se `filtrarDataPor=PAGAMENTO` traz também as cobranças canceladas e expiradas pela data da situação.
3. Tempo real da emissão assíncrona (o SAX Web consulta 3 vezes em 1,5 s e, se ainda não saiu, completa na próxima rodada da fila).
