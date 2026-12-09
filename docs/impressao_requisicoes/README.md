# Impressão automática das requisições de transferência

Programa `imprimir_requisicao.exe` (Windows do cliente) imprime as requisições de transferência entre setores
(`principal.movinterno`, `TIPO_MOV = 'T'`) na impressora padrão do computador. **A API não gera o PDF**: entrega os
dados, marca a requisição como impressa e o programa monta o PDF (cabeçalho, itens, histórico e os blocos de corte,
um por item) e manda para a impressora.

Mesmo padrão do agente de etiquetas (`/impressao/etiquetas`): **só token da aplicação** (header `token-api-sax`, o
`token_api` da empresa na Xkey), sem JWT, com a empresa na URL: `/cnpj/<cnpj>/impressao/requisicoes/...`.

## Rotas (todas `POST`, JSON)

| Rota | Corpo | Resposta |
|---|---|---|
| `/impressao/requisicoes/pendentes` | `{ max?, filial? }` (máx. 20 por chamada) | `{ success, total, requisicoes: [dados] }`: em aberto ou efetuadas, sem `DATA_IMPRESSAO` e com `DATA_REQUISICAO` (as antigas não imprimem). Mais antigas primeiro |
| `/impressao/requisicoes/dados` | `{ codigo, filial? }` | `{ success, requisicao: dados }` (404 se não existir ou não for transferência). Não marca nada: teste e reimpressão |
| `/impressao/requisicoes/marcar` | `{ codigo }` | 200 `{ marcada }`; **409** se já estava impressa (outro processo ou tela imprimiu) |
| `/impressao/requisicoes/desmarcar` | `{ codigo }` | 200 `{ desmarcada }`; 409 se a marca tem mais de 60 minutos (impressão antiga nunca é apagada) |

`dados`: `codigo`, `situacao`, `data_mov`, `data_requisicao`, `requerente_id/nome`, `origem_id/nome`, `destino_id/nome`,
`producao_id`, `pedido_id`, `os_codigo`, `cliente_id`, `cliente_nome` (cliente da OS: `cad_orca.CLIENTE`), `historico`, `itens[]` (`item`, `produto`, `quantidade`, `unidade`,
`referencia`, `codigo_barras`, `descricao`) e `empresa` (`razao_social`, `cnpj`, `decimal_prod_qtde`).

**OS** = `cad_orca.CODIGO`: o pedido da própria requisição (`PEDIDO_ID`) ou, sem ele, o da ordem de produção
(`producao.producoes.COD_PRODUCAO`; valores como `R-123` de reimpressão não são OS).

## Fluxo do programa

1. `pendentes` → recebe os dados.
2. Monta o PDF.
3. `marcar` → **409** = outro já imprimiu, descarta o PDF. 200 = segue.
4. Manda para a impressora padrão do Windows (ou a de `IMPRESSAO_IMPRESSORA`).
5. Se a impressora falhar: `desmarcar` (a requisição volta para a fila e é tentada no próximo ciclo, de 30 s).

## Banco

Nada novo: usa as colunas `DATA_REQUISICAO` e `DATA_IMPRESSAO` da `movinterno`
(`scripts_banco/script_movinterno_datas_recebedor.sql`). Sem elas na empresa, `pendentes`, `marcar` e `desmarcar`
respondem 422 explicando o script. A marca usa a mesma rotina do relatório do SAX Web
(`services/estoque/movinterno.js#marcarImpressao`), então "impressa" vale para todas as telas.

## Código

`routes/compra/requisicao_impressao.js` → `controllers/compra/requisicao_impressao.js` →
`services/estoque/movinterno_impressao.js`. Testes: `test/compra/requisicao_impressao.test.js`.
