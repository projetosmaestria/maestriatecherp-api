# Relatório Comissão sobre montagem (Compras e Estoque > Montagem)

Relatório do desktop `_Shared/forms_relatorio/u_relatorioComissaoMontagem.pas` com o FastReport
`RELATORIO/arquivos_de_relatorio/relatorioComissaoMontagem.fr3` (menu Compras > Relatórios > Relatório Comissão
s/Montagem, `u_menucompra.pas`), levado ao SAX Web em 14/12/2026.

- API: `GET /comissao_montagem` e `GET /comissao_montagem/opcoes` (`controllers/compra/comissao_montagem.js`, consulta
  e cálculo em `services/estoque/comissao_montagem.js`, teste em `test/compra/comissao_montagem.test.js`).
- Tela: `purchase/assembly_commission` (`app/Controllers/Purchase/Assembly_commission.php`,
  `public/dist/js/purchase/assembly_commission/`), no menu Montagem, junto dos Lotes de montagem.
- Permissão: 063.05 (Aba Venda e Faturamento > Montagem > 063 - Lotes de montagem > Relatórios). O desktop não pedia
  permissão nenhuma para este relatório.
- Ajuda: post da wiki `saxweb-relatorio-comissao-sobre-montagem`.

## Como o desktop faz

- **Filtros:** período por data de abertura ou de finalização do lote (padrão: finalização), situação do lote
  (Todos, Aberto, Finalizado), produto produzido, setor de origem, responsável, lote de montagem e agrupar por
  (Nenhum, Produto, Responsável, Lote; "Nenhum" também agrupa por lote).
- **Consulta** (`ProLote` do fr3): uma linha por responsável do lote (`resp_lote`) × produto do lote (`pro_lote`), com
  `cad_vend`, `cad_prod`, `cad_lote`, a unidade padrão de saída (`unid_prod.PADR_SAI = 'S'`) e o setor de origem
  (`setores`), e o número de responsáveis do lote (`NUM_DIV`).
- **Valor unitário:** `prod_comis_montagem.VALOR_COMISSAO` da empresa do setor de origem + setor + produto; sem
  cadastro, 0 (o `cad_prod.VALOR_COMISSAO_MONTAGEM` ficou comentado no fr3).
- **Regra do lote grande** (fixa no fr3): produto do grupo 1, subgrupo 2 com produzido ≥ 250 divide a quantidade entre
  os responsáveis do lote; com mais de um responsável o valor unitário é 1,82; com um só, o da tabela. A linha leva a
  marca "(*)" e a quantidade em negrito.
- **Comissão da linha:** quantidade creditada × valor unitário. Nos outros casos, cada responsável recebe sobre o
  produzido inteiro do produto.
- **Saída:** cabeçalho do grupo ("Lote: N Setor: código/nome, Filial: N", "Produto: código-descrição" ou
  "Responsável: código-nome"), colunas Lote, Setor, Produto, Descrição, Qtde. produzido, Situação, Unit. comissão,
  Total comissão e Responsáveis (apelidos de todos os responsáveis do lote, separados por "/"), subtotal por grupo e
  total geral. O botão Excel existia mas estava escondido.

## Como ficou no SAX Web

- **Mesmo cálculo:** a regra do lote grande e o valor de `prod_comis_montagem` estão em `calcularComissao`, uma função
  pura e coberta por testes; os números 1, 2, 250 e 1,82 ficam numa constante (`REGRA_LOTE_GRANDE`).
- **Grid:** uma linha por responsável × produto, como o fr3, mas com o responsável da linha (no desktop a coluna
  mostrava todos os responsáveis, e as linhas pareciam repetidas). Os demais responsáveis do lote aparecem abaixo.
  Linha sem valor cadastrado em `prod_comis_montagem` é sinalizada.
- **Unidade numa subconsulta:** o `JOIN` do fr3 tirava do relatório o produto sem unidade padrão de saída e duplicava
  a linha quando havia mais de uma. Na base conferida (out/2026, 1.294 linhas) o resultado é o mesmo do fr3.
- **Lote sem setor de origem** (lote automático do faturamento, `ORIGEM = 0`): valor 0. No desktop a consulta do valor
  quebrava (filial vazia no SQL).
- **Subtotal da quantidade por lote:** soma os produtos do lote que estão no filtro. O fr3 lia o lote inteiro, então
  ao filtrar um produto o subtotal trazia também os outros produtos do lote.
- **Visibilidade:** como a tela de Lotes de montagem, pela empresa do setor de origem liberada ao usuário; lote sem
  setor é visível a todos. Filtrar um setor de empresa não liberada dá 403.
- **Período obrigatório** (a tela abre com o mês atual). O cálculo é feito em memória para os subtotais, então o filtro
  aceita até 20.000 linhas; acima disso a API responde 422 pedindo um filtro menor. Um mês na base conferida: 1.294
  linhas em cerca de 0,3 s a 1,2 s.
- **Paginação:** a grid pede 50 por página (até 500) e recebe só os subtotais dos grupos da página (do grupo inteiro);
  `limit=-1` traz tudo, para exportar em PDF (agrupado como o fr3), Excel ou CSV.

## Resposta de `GET /comissao_montagem`

```json
{
  "total": 1294,
  "data": [{ "id": 151032, "lote": 20167, "item": 1, "data_abertura": "2026-10-01", "data_fechamento": "2026-10-01",
             "situacao": "F", "setor": 1, "setor_nome": "Montagem", "filial": 1, "produto": 254, "descricao": "...",
             "unidade": "UN", "grupo": 1, "subgrupo": 2, "responsavel": 90, "responsavel_nome": "...", "apelido": "...",
             "num_div": 2, "qtde": 375, "produzido": 375, "valor_tabela": 1.82, "qtde_creditada": 187.5,
             "valor_unitario": 1.82, "comissao": 341.25, "lote_grande": true, "sem_valor": false,
             "grupo_chave": "l20167", "responsaveis": "ANA/BIA" }],
  "grupos": [{ "chave": "l20167", "titulo": "Lote: 20167 · Setor: 1/Montagem · Empresa 1", "registros": 2,
               "produzido": 375, "comissao": 682.5 }],
  "totais": { "registros": 1294, "grupos": 797, "lotes": 797, "produzido": 112962, "comissao": 161446.8,
              "sem_valor": 0, "lote_grande": 100 },
  "contexto": { "periodo": "finalizacao", "data_inicial": "2026-10-01", "data_final": "2026-10-31",
                "situacao": "todos", "agrupar": "lote", "lote": null, "regra_lote_grande": { "grupo": 1, "subgrupo": 2,
                "minimo": 250, "valorDividido": 1.82 } }
}
```

`grupos` traz só os grupos das linhas da página; com `limit=-1`, todos. `contexto.lote` vem com abertura, fechamento
e situação quando o filtro tem um lote.

## Insumos e valores (24/12/2026)

O "Controle diário" do desktop não ganhou tela própria: é este relatório com duas opções na tela e na exportação.

- **Insumos** (`insumos=1` na API): cada linha traz `insumos`, os componentes gravados no lote para aquele produto
  (`subproduto`, `descricao`, `unidade`, `quantidade`). No PDF e na tela aparecem abaixo do produto. Não mudam o cálculo.
- **Valores: Ocultar** (só no front, `valores=N`): tira o valor unitário e a comissão da tela e dos arquivos. O PDF
  sai com o título "Controle de montagem".
- Data vazia gravada como `0000-00-00` pelo desktop volta em branco (a planilha mostrava 00/00/0000).
