# Relatório Cruzamento de Frete — levantamento e decisões (15/12/2026)

Tela do SAX desktop: **Compras > Arquivos Transportadora > Relatório Cruzamento de Frete**
(`_Shared/forms_relatorio/u_relatorioCruzamentoFrete.pas`, impressão `RELATORIO/arquivos_de_relatorio/relatorioCruzamentoFrete.fr3`;
aberta por `u_menucompra.pas` `MenuTranspCruzamentoFreteClick`, sem conferir permissão).

O relatório compara, nota a nota, três valores de frete para achar diferenças entre o que foi cobrado e o que a
transportadora cobrou:

| Coluna | Origem |
|---|---|
| Frete da nota | `principal.cad_nf.VALOR_FRETE` |
| Frete da API | `principal.cad_orca.VALOR_FRETE_API` (frete calculado pela integração no pedido da nota) |
| Frete do CT-e | `VALOR_FRETE` da nota de transação tipo `H` (conhecimento de transporte) que referenciou a nota em `principal.fatur_refer` |

## Regras do desktop mantidas

- Só notas com algum frete: `nf.VALOR_FRETE > 0 OR o.VALOR_FRETE > 0 OR o.VALOR_FRETE_API > 0`.
- Filtro (botão Filtrar): emissão no período (obrigatório), empresa, transportadora (`nf.TRANSPORTADORA`) e vendedor da
  nota (`nf.VEND1`), sem as canceladas (`CANCELADA = 'S'`) nem as com NF-e cancelada/rejeitada (`SITUACAO_NFE` C ou R).
  Ordem: emissão mais recente primeiro.
- Nota avulsa (campo da nota + Incluir): entra mesmo fora do filtro e mesmo cancelada, com o aviso "nota cancelada ou
  rejeitada"; precisa ter algum frete ("nota não encontrada ou sem valor de frete").
- Transportadora mostrada: a da nota; na nota de transação tipo H, o próprio fornecedor da nota.
- Totais: quantidade de notas e a soma de cada frete; seleção de notas e impressão das selecionadas (sem seleção, todas
  as notas do filtro).
- Colunas da impressão: data de emissão, filial, número-série, pedido, pedido externo (`PEDIDO_PARCEIRO_PRECODE`),
  vendedor (código-apelido), localidade (cidade-UF do cliente/fornecedor) e os três fretes.

## Diferenças de propósito

| Desktop | SAX Web | Por quê |
|---|---|---|
| Sem permissão | 486.04 (Arquivo OCORREN > Relatórios) | A web exige permissão em toda tela; é a de relatórios do mesmo grupo "Arquivos Transportadora" (mesmo critério do relatório de comissão sobre montagem, 063.05). Não precisou de permissão nova nem de mudança no desktop |
| Empresa começa na logada | Começa em "todas as liberadas" | A API não tem a empresa logada; o usuário escolhe a empresa no filtro. Só aparecem e só entram notas das empresas liberadas ao usuário (Liberação de filial) |
| Uma consulta por nota para o frete do CT-e | Subconsulta na mesma consulta | Evita N+1 e a barra de progresso |
| Com mais de um CT-e referenciando a nota, o primeiro que o banco devolvesse | O mais recente (`REFERENCIADOR` maior) | Resultado sempre igual |
| A impressão das selecionadas tirava a nota avulsa cancelada (o fr3 filtrava canceladas) | Sai o que está na tela | O usuário incluiu a nota de propósito |
| Nota avulsa de qualquer empresa | Só de empresa liberada | Visibilidade por empresa do SAX Web |
| Só PDF | PDF, Excel e CSV, e a grid paginada no servidor com os totais do filtro inteiro | Padrão das telas de relatório |

Observação para quem confere os números: o frete do CT-e é o valor do conhecimento inteiro. Um CT-e que referencia
várias notas aparece com o mesmo valor em cada uma, e a soma da coluna conta esse valor mais de uma vez (igual ao desktop).

## Banco

Só leitura, sem script. Índices usados: `cad_nf.EMISSAO` (`DATA_EMISSAO`), `cad_nf.PEDIDO`, `cad_nf.VENDEDOR` (`VEND1`)
e `fatur_refer.REFERENCIADO`. Na base demo (15/12/2026): 282 notas com frete entre 10/2025 e 10/2026, nenhuma referência
de CT-e (`fatur_refer` vazia); consulta do filtro inteiro com totais em cerca de 110 ms.

## API

`GET /cruzamento_frete` (filtro, página e totais), `GET /cruzamento_frete/nota/:codigo` (nota avulsa) e
`GET /cruzamento_frete/opcoes` (empresas liberadas). Testes em `test/compras/cruzamento_frete.test.js`.
