# Travas comerciais do orçamento de venda e da OS

Decisões aprovadas em 22/12/2026. Fonte das regras no desktop: `CadOrcamentos.pas` e `FuncaoFinalizarOrc` (`uFuncoesGenericasOrcamento.pas`).
Código: `controllers/vendas/pedido_venda_travas.js`, chamado por `pedido_venda_gravacao.js`; bloqueio do cliente em
`services/vendas/bloqueio_venda/conferencia.js` (`conferirEtapa`).

## Onde vale

- SAX Web (formulário do computador e do celular, "Finalizar" da grid e da visualização), aplicativo, "Gerar orçamento" do
  CRM e quem usa `POST /pedidos_venda` com token de integração.
- Não vale para os pedidos criados pelas integrações internas (Mercos, marketplaces: `gravacao().interno`) nem para contratos
  (`cad_orca.TIPO = 4`).
- No aplicativo, a primeira versão só mostra o motivo; a confirmação é feita no SAX Web.

## Primeira entrega

| Trava | Quando | Regra | Quem pode passar |
|---|---|---|---|
| Carteira | ao escolher ou trocar o cliente | cliente com outro vendedor é recusado; sem vendedor é livre | 001.18 |
| Bloqueio do cliente (manual, crédito, atraso) | ao escolher e ao gravar | só avisa, mesmo que o desktop bloqueie nessa etapa | — |
| Bloqueio do cliente | ao finalizar | segue a etapa "Finalizar orçamento" (`fin_orcamento`) de `bloq_venda` | 017.21, com confirmação e log |
| Validade | ao mudar a data | padrão = cadastro + `DIAS_VALIDADE_ORCAMENTO`; não pode ser anterior ao cadastro | 017.66 |
| Vencido | ao finalizar | só quando a data gravada é anterior a hoje | 017.67, com confirmação e log |
| Estoque | ao gravar orçamento novo | `VERIFICA_ESTOQ_GRAVAR_ORCAMENTO = 'S'`, pelo estoque real no setor | só supervisor, com confirmação e log |
| Estoque | ao finalizar orçamento | barra se `ESTOQUE_ZERADO = 'N'` e `CONVERTER_PEDIDO_ESTOQUE_ZERADO = 'N'` na empresa | ninguém |

A comparação de estoque soma as linhas do mesmo produto, usa a unidade base e não conta o próprio orçamento contra ele
(o desktop contava duas vezes quando a fórmula desconta os orçamentos em aberto).

## Protocolo de confirmação

A API responde 422 `{ codigo: 'confirmar_travas', confirmacoes: [{ chave, titulo, motivos, texto }], erros, message }`. A tela
pergunta (`public/dist/js/general/sales/utils/travas_orcamento.js` no SAX Web) e manda a mesma gravação com
`confirmacoes: ['credito', 'vencido', 'estoque', 'custo', 'margem']`. A permissão é conferida de novo na segunda chamada.

## Segunda entrega

Decisões aprovadas em 22/12/2026. Permissão nova não há: todas já existem no desktop.

| Trava | Quando | Regra | Quem pode passar |
|---|---|---|---|
| Custo zerado | ao finalizar orçamento e OS | produto com custo médio zero: `empresas.CUSTO_ZERADO = 'N'` barra; 'S' ou vazio pede confirmação, com log | ninguém / qualquer um |
| Margem mínima | ao finalizar orçamento e OS | margem dos produtos abaixo de `empresas.MARGEM_MIN` (> 0) | 017.38, com confirmação e log |
| Cliente com orçamento vencido | orçamento novo e troca de cliente | `parametros.VERIFICAR_PRAZOS_ORCAMENTOS_OS = 'S'` e outro orçamento (TIPO 1) em aberto com a validade vencida | 017.71 |
| Endereço de entrega | ao mudar o endereço | padrão = endereço de entrega do cadastro, senão o principal, no registro novo e na troca do cliente | 017.32 em aberto; 019.29 no pedido aprovado |
| Unidade do produto | item novo fora da unidade de venda padrão, ou troca da gravada | preço, mínimo, estoque e custo na unidade escolhida | 017.65 |

- Margem = (base − custo) ÷ base, com base = líquido dos produtos − acréscimos do cliente (`PERC_ACRESC`) e da forma
  (`ACRESCIMO`). Serviço não entra. Sem a 017.38 a mensagem não mostra a margem calculada.
- Custo do item: o gravado em `pro_orca`; o item novo, com a unidade trocada ou gravado com custo zero usa o custo atual do cadastro.
  Ao trocar a unidade de um item gravado, `CUSTO_MEDIO` e `ULT_CUSTO` são refeitos (antes ficavam na unidade antiga).
- Diferença do desktop: no orçamento vencido, o desktop conta qualquer orçamento não aprovado, mesmo dentro da validade.
- Endereço: `controllers/vendas/pedido_venda_entrega.js`. A cidade precisa existir em `municipios` (grava `CODIGO_IBGE_CLI`).
  Os impostos seguem o cadastro do cliente; a nota faturada pelo pedido leva o endereço de entrega.
- "Gerar orçamento" do CRM não confere a 017.65: a unidade já foi escolhida na oportunidade.
- Aplicativo: só mostra o motivo; confirmação, endereço e unidade ficam no SAX Web.

Fora: estoque da OS, pedido faturado parcial (o SAX Web não altera), endereço de retirada e dados do destinatário, e
"Duplicar", que copia o orçamento sem passar pelas travas.
