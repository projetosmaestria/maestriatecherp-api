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
`confirmacoes: ['credito', 'vencido', 'estoque']`. A permissão é conferida de novo na segunda chamada.

## Segunda entrega (pendente)

Custo zerado, margem mínima (017.38), cliente com orçamento vencido (017.71), endereço de entrega (019.29) e unidade por item
(017.65: a API já aceita; faltam o campo na tela e a conferência da permissão). O estoque da OS ficou para depois.
