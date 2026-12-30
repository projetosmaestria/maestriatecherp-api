# Sicoob: APIs de pagamento a fornecedores

Resumo das especificações públicas de https://developers.sicoob.com.br/portal/apis, consultadas em 29/12/2026. É o que o
SAX Web usa em `services/financeiro/remessa_pagamento/sicoob_api.js`; na dúvida, vale o portal.

## Acesso

- OAuth 2.0 `client_credentials` com certificado A1 (mTLS) em
  `https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token`; o token dura 300 s.
- Toda chamada leva `Authorization: Bearer` e o cabeçalho `client_id`.
- O aplicativo de pagamentos é novo no portal (o `client_id` da cobrança não serve), com IP fixo cadastrado e aprovação
  dos responsáveis pela conta.
- Base de produção: `https://api.sicoob.com.br`. Testes: `https://sandbox.sicoob.com.br/sicoob/sandbox`, com token fixo.

| API | Caminho | Escopos | Chamadas usadas |
|---|---|---|---|
| PIX Pagamentos v3 | `/pix-pagamentos/v3` | `pixpagamentos_escrita pixpagamentos_consulta` | 1 por segundo |
| Cobrança Bancária Pagamentos v3 | `/pagamentos/v3` | `pagamentos_inclusao pagamentos_consulta pagamentos_alteracao` | 2 por segundo |
| SPB Transferências v3 (TED) | `/spb/v3` | `spb_escrita spb_consulta openid` | 2 por segundo |
| Conta Corrente Transferências v4 | `/conta-corrente/v4` | `cco_transferencias openid` | 2 por segundo |

## O que cada uma faz

| | PIX | Boleto | TED | Entre contas Sicoob |
|---|---|---|---|---|
| Enviar | `POST /pagamentos/lotes/{uuid}`, até 10 | `GET /boletos/{barras}` e `POST /boletos/pagamentos/{barras}` | `POST /transferencias` | `POST /transferencias` |
| Identificação | `idItem` (UUID) | `x-idempotency-key`: cooperativa-conta-UUID | `idExterno` (ID do item da remessa) | `x-idempotency-key` |
| Resposta | 202 | 200 ou 202 (falta assinar) | 202 | 201 = feita |
| Consultar | lote e `GET /pagamentos/pix/{endToEndId}` | `/comprovantes`, pelo número ou pela chave | `GET /transferencias/{idExterno}` | não há |
| Cancelar | não há | `DELETE .../agendamentos/{id}` | `DELETE /transferencias/agendamentos/{idExterno}` | não há |

- PIX: `PENDENTE_ASSINATURA`, `AGENDADO`, `PROCESSADO_SUCESSO`, `PROCESSADO_ERRO`, `PROCESSADO_REJEICAO`. Pago é só
  `FINALIZADO` na consulta pelo `endToEndId`.
- Boleto: `Agendado`, `Efetivado`, `Rejeitado`, `Cancelado`.
- TED: não aceita conta de destino do Sicoob. `TED-45` e `TED-71` = pedido repetido (o banco já recebeu).
- Entre contas: só conta corrente está documentada.

## A confirmar na homologação

- Se o 201 da transferência entre contas sai antes da assinatura do responsável.
- A lista de situações da TED (o portal não traz).
- Limites, horários de corte e se um só responsável consegue assinar.
