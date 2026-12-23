# SPED PIS/COFINS na API: motor (etapa 5, entrega 1)

Decisões aprovadas em 23/12/2026: `01_levantamento.md`. Código em `services/sped_contribuicoes/`, sobre o motor do SPED
Fiscal (`services/sped_fiscal/`: escritor, leitura do espelho, cadastros do bloco 0 e listas da validação).

**O arquivo desta entrega ainda não serve para entregar**: os blocos F, I, M e 1 saem vazios e o resultado leva
`completo: false`. Não há rota nem tela; a apuração e os créditos são da entrega 2, e a tela, da entrega 3.

## Módulos

| Arquivo | O que faz |
|---|---|
| `leiaute.js`, `leiaute/registros.json` | Leiaute 006, escolhido pela data **final** do período. Tabelas `sped_contrib_leiaute_versao` e `sped_contrib_leiaute`, geradas por `scripts/sped_contrib_leiaute_sql.js` (`--conferir` compara os scripts com o JSON) |
| `leitura.js` | Todos os estabelecimentos com a mesma raiz do CNPJ, a matriz primeiro; notas do espelho fiscal pela data de entrada ou saída |
| `regras.js` | Classificação do item pelo CST, valores, natureza do crédito |
| `documentos.js` | Em qual registro cada nota entra e o motivo das que ficam de fora |
| `blocos.js`, `bloco0.js`, `contas.js`, `totais.js` | Registros A, C, D e 0, conta contábil e totais |
| `motor.js` | `gerar(ctx)`: monta tudo, só com SELECT |
| `validacao.js` | `validar(ctx)`: monta e devolve `{ bloqueios, avisos, resultado }` |

## O que entra

O CST do PIS/COFINS do item decide, não o tipo da transação:

| Item | Resultado |
|---|---|
| Saída com CST 01 a 09 | Receita. CST 03 bloqueia (não montado) |
| Entrada com CST 50 a 56 ou 60 a 66, lucro real | Crédito, inclusive a devolução de venda |
| Devolução de compra, lucro real | Sai com CST 49 e sem base; o estorno do crédito é ajuste do bloco M (entrega 2) |
| Devolução de venda, lucro presumido | Sai com CST 98 e sem base; a redução da base é do bloco M (entrega 2) |
| Demais | Fora; se a nota tem outro item que entra, a nota vai inteira |

| Documento | Registro |
|---|---|
| Só serviços (NFS-e, nota de serviço) | A100/A170 |
| 01, 1B, 04 e 55 | C100/C170, com C120 na importação |
| 65 | C100/C175 (resumo, sem participante nem item) |
| 06, 28, 29, 66 e a NF-e só de energia, com crédito | C500/C501/C505 |
| Transporte com crédito | D100/D101/D105 |
| 21 e 22 com crédito | D500/D501/D505 |

Não montados: CT-e emitidos (D200) e receita em modelo sem registro **bloqueiam**; crédito em modelo sem registro (ex.: 62)
só **avisa**; serviço do exterior com crédito (A120) bloqueia.

## Valores

- Valor = base × alíquota, como o validador recalcula. Diferença acima de R$ 0,02 para o gravado vira aviso; quando o valor do
  item está **zerado** com base e alíquota preenchidas, o aviso é próprio, com o total em `resumo.valorZerado`. Na base de testes
  isso acontece em notas de industrialização (CFOP 1124 e 2124), com o valor certo só no cabeçalho da nota.
- Frete sem PIS/COFINS no espelho nunca entra sozinho: vai em `resumo.fretesSemCredito`. Marcado na opção `fretes`, a base é o
  total menos o ICMS (Lei 14.592/2023).
- 0111 (rateio): receita bruta dos itens de receita, sem a venda de imobilizado.

## Natureza da base do crédito

Ordem: escolha do usuário; a do serviço ou da transação, quando não for 13 (valor inicial do cadastro); a do CFOP (tabela da
Receita, versão 1.10, em `NATUREZA_POR_CFOP`); 13. No C170 não há campo de natureza: o validador usa o CFOP, e por isso um CFOP
fora da tabela com CST de crédito vira aviso. Uso e consumo (1556, 1407) está na tabela, natureza 02: avisa, não bloqueia.
Imobilizado (1551, 1406) não está: o crédito dele é do bloco F.

## Conta contábil

O campo é obrigatório e **o SAX não liga a nota a uma conta do plano contábil**. O motor recebe as contas pela opção
`contas: { receita, credito, cfop: { '1252': conta } }` (código reduzido; a do CFOP vale antes) e bloqueia, listando os CFOPs,
quando falta. O presumido dispensado da ECD usa o texto do Guia (`dispensaEcd`). Onde guardar essas contas é decisão da
entrega 2.

## Opções de `gerar`

`regime`, `apropriacao` ('2' rateio, padrão; '1' direta), `finalidade` e `reciboAnterior`, `atividade`, `contador`, `contas`,
`dispensaEcd`, `naturezas` (`{ '<nota>|<item>': '05' }` ou `{ '<nota>': '05' }`) e `fretes` (`{ '<nota>': { indNatFrt, cst } }`).

## Mudanças no SPED Fiscal

Escritor com ordem de blocos por parâmetro, `montar0500` separado e gerador de script parametrizado: o arquivo do SPED Fiscal
não muda. Uma correção: conta do plano com data `0000-00-00` gerava data inválida no 0500; agora vale a data de cadastro ou o
início do período.

## Testes

`npx jest test/sped_contribuicoes` (regras, leiaute, motor e validação; dados inventados). Falta passar o arquivo no validador da
Receita, o que só faz sentido com o bloco M.
