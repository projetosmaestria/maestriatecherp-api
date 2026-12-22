# Situações e anexos dos títulos (Recebimentos e Pagamentos)

Cartório, protesto, caução, perdido, aceite e anexos do menu de contexto do desktop, no SAX Web. Decisões aprovadas em 22/12/2026.

## Onde fica

- Serviço: `services/financeiro/titulo_situacoes.js` (regras puras em `lerDados` e `avaliar`; `gravar` aplica no título).
- API: `controllers/financeiro/titulos_situacoes.js` e `titulos_anexos.js`; rotas `/contas_receber` e `/contas_pagar`: `POST /situacoes/previa`, `POST /situacoes`, `GET|POST /:id/anexos`, `GET|DELETE /:id/anexos/:anexo`.
- Front: `financial/titulos_situacoes.js` e `helpers/anexos_registro.js` (comum às vendas).

## Decisões

1. As ações ficam em "Mais ações" (linha, cartão e prévia) e no botão "Situação" do cabeçalho, para os títulos marcados.
2. Recebimentos: enviar e retirar de cartório, protesto e caução; marcar e estornar perdido. Motivo obrigatório no perdido.
3. Título já baixado ou agrupado em outro não entra. O lote é tudo ou nada: 409 com a lista dos que impedem.
4. Uma situação por vez: a nova encerra a anterior, e a tela avisa antes (409 com `confirmar` se a situação mudou depois da conferência). O protesto pode ser reenviado depois da retirada.
5. Boleto registrado no banco: a tela avisa que a ação só muda o título no SAX. Nenhum comando vai ao banco.
6. A entrada e a saída do cartório são gravadas em `ct_receb_cartorio`, que a cobrança automática lê. O retorno do banco (`cobranca_bancaria/eventos.js`) passou a gravar a entrada também.
7. Aceite em Pagamentos, um ou vários, com tipo, multa e juros. Ao retirar, tipo, multa e juros ficam (o desktop zera).
8. Perdido em Pagamentos usa a permissão do desktop, 102.11. `ct_pagar` não tem coluna de motivo: ele fica no histórico de alterações.
9. Anexos nas tabelas do desktop (`anexo_conta_receber`, `anexo_conta_pagar`), até 10 MB cada. Os de Pagamentos aparecem também na alçada do aplicativo.
10. Sem script de banco e sem permissão nova.

## Permissões

| Ação | Código |
|---|---|
| Perdido (Recebimentos e Pagamentos) | 102.11 |
| Cartório e protesto | 102.16 |
| Caução | 102.18 |
| Anexos de Recebimentos | 102.26 |
| Aceite | 115.09 |
| Anexos de Pagamentos | 115.17 |

Em Pagamentos valem também as de consulta da tela e a da origem do título.

## Regras de detalhe

- Retirar do cartório ou do protesto encerra os dois, como no desktop. `DATA_PROTESTO_SAI` só é gravada se o título estava em protesto.
- "Em protesto" = entrada válida e saída vazia ou anterior à entrada.
- O protesto não tira do cartório, mas encerra caução e perdido. A caução encerra cartório, protesto e perdido.
- Marcar perdido encerra cartório e caução e não mexe no protesto.
- A data não pode ser futura; a retirada não pode ser antes do envio.
- Pagamento em remessa não vira perdido nem troca de tipo. Trocar o tipo no aceite de título de faturamento exige 143.05.
- Dar aceite em título que já tem aceite atualiza tipo, multa e juros.
- Até 500 títulos por vez e motivo com até 1.000 caracteres. Base sem `ct_receb_cartorio` não falha.

## Ficam para depois

Juros e atualização monetária, duplicata e recibos, promessas, tarefas, planilhas com rateio e integrações de pagamento.
