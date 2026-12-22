# Retrabalhos — vínculo com compras e contas a pagar (22/12/2026)

Sem chamado: Melhoria interna. Solicitação de compra, orçamento/pedido de compra e título a pagar ganham o campo opcional
**Retrabalho**. O retrabalho mostra tudo o que foi comprado e pago por causa dele, e o que foi pago entra no custo.

## Decisões aprovadas

1. Coluna `RETRABALHO_ID INT NULL` com índice em `principal.cad_comp`, `principal.solic_compra` e `financeiro.ct_pagar`,
   sem chave estrangeira; `NULL` = sem retrabalho. Na implementação ela também entrou em `principal.solic_servico` e
   `principal.solic_compra_sem_cadastro`: a tela de solicitações grava serviços e produtos sem cadastro nessas tabelas.
2. Campo opcional nos três formulários, com a busca única `helpers/buscas/retrabalho.js` (`GET /retrabalho/busca`).
3. Aceita retrabalho em qualquer situação, inclusive resolvido.
4. O retrabalho da solicitação passa para o orçamento gerado a partir dela.
5. Títulos vinculados somam no custo como **Outros gastos vinculados**; orçamentos e solicitações são só consulta.
6. Seção "Compras e pagamentos vinculados" na tela do retrabalho (`GET /retrabalho/:id/vinculados`).
7. Coluna da grid e filtro avançado nas três listagens; filtro pronto "Com retrabalho" no contas a pagar.
8. Sem permissão nova: vale a de cada tela. A busca exige só o login; a seção do retrabalho, a 1048.01.
9. No desktop, só a coluna no banco (nenhuma tela muda).
10. Aplicativo fora desta entrega.

## Regras (`services/ppcp/retrabalho_vinculos.js`)

- **Gravação**: fora do corpo mantém o gravado (aplicativo e telas antigas); vazio, nulo ou `0` tira o vínculo; código que
  não existe ou é de empresa não liberada responde 422. O já gravado continua aceito para quem altera o resto do registro.
- **Solicitação → orçamento** (cotação, necessidade de compra e vínculo direto): só quando o orçamento está sem retrabalho
  e as solicitações apontam para um único. Com retrabalhos diferentes fica vazio, para o comprador escolher.
- **Produto sem cadastro**: ao virar produto, o vínculo vai para a solicitação criada, e a original deixa de ser contada.
- **Cópias**: duplicar orçamento ou título, parcelar e a baixa parcial levam o vínculo.
- **Custo sem repetir**: os títulos gerados pelas despesas do retrabalho já entram em "Despesas" e **não** recebem
  `RETRABALHO_ID`; aparecem na seção com o selo "Gerado pelas despesas" (`retrabalho_despesa.TITULO`).
- **Exclusão**: retrabalho com vínculo não é excluído (409 com as quantidades); tire o vínculo ou marque como resolvido.
- As listas da seção trazem só as empresas liberadas ao usuário; o custo soma todas.

## Limite conhecido

Os títulos da nota de entrada de um pedido de compra são gerados pelo SAX desktop, que não conhece o vínculo: o título
nasce sem retrabalho e precisa ser vinculado em Financeiro > Pagamentos para entrar no custo.

Banco: `scripts_banco/script_retrabalho_vinculos.sql`, aplicado **antes** de subir a API.
