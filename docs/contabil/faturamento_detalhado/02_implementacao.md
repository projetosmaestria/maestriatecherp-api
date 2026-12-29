# Faturamento detalhado no SAX Web: como ficou

Tela: Contábil e Escrita > Escrita fiscal > Apurações > Faturamento detalhado (`accounting/detailed_billing` no front).
Só leitura: nenhuma tabela, coluna ou índice foi criado.

## API

| Rota | Para que serve |
|---|---|
| `GET /contabil_faturamento_detalhado` | Notas do período, total e totais de entradas, saídas e geral |
| `GET /contabil_faturamento_detalhado/filtros` | Campos do filtro avançado, colunas da grid e filtros prontos |
| `GET /contabil_faturamento_detalhado/opcoes` | Empresas liberadas e tipos de transação |
| `GET /contabil_faturamento_detalhado/:id` | Prévia da nota: impostos dos itens ao lado dos da nota, e os itens |

- `services/contabil/faturamento_detalhado.js`: consulta e totais.
- `controllers/contabil/faturamento_detalhado_filtros.js`: catálogo de campos e colunas e as expressões dos impostos.

## Regras

- **Período** obrigatório, de até 366 dias, pela data de saída ou entrada. Nota com erro de gravação não entra.
- **Empresas**: só as liberadas ao usuário; nota de outra empresa responde 404.
- **Imposto**: soma dos tributos dos itens (produtos e serviços); se não houver, o valor da nota. Frete, seguro e outras
  despesas vêm sempre da nota.
- **Diferença**: avisada quando os dois valores existem e diferem em mais de R$ 0,05. As bases de cálculo não são
  comparadas. Na compra é comum e legítima no PIS/PASEP e na COFINS: a nota traz o valor do fornecedor e os itens, o crédito.
- **IBS e CBS**: só nas notas emitidas a partir de 01/01/2027. Em banco sem as tabelas de IBS e CBS dos itens (desktop
  ainda sem a atualização da reforma), a consulta segue sem elas e os dois campos ficam zerados, em vez de dar erro.
- **Canceladas**: aparecem na lista e não entram nos totais.
- **Permissão**: 021.01, que já existia no catálogo e no desktop. Abrir a nota segue a 033.01.

## Diferenças em relação ao desktop

O relatório do desktop foi corrigido em 29/12/2026 (newsax, develop 144f1f1ff) e passou a seguir as mesmas regras:
todas as notas (inclusive só de serviço), imposto dos itens e, na falta, o da nota, canceladas fora dos totais, nota
com erro de gravação fora, filtros de número, situação, tipo, projeto e atividade do rateio, e só as empresas liberadas.
A consulta foi conferida nota a nota com a desta tela (engepad, aguia e rjtubos: mesmas notas, valores e totais).
Continuam diferentes:

- Entram todas as séries; o filtro avançado tem "Série gera livro fiscal" para reproduzir o relatório em HTML do desktop,
  que só trazia essas.
- O desktop não avisa a diferença entre os impostos dos itens e os da nota, e não mostra FCP, IBS e CBS.
- O relatório do desktop fica gravado no banco de cada cliente: a correção só vale depois de atualizar o relatório pelo
  cadastro de relatórios.

## Exportação

- XLSX (abas Notas e Totais) e CSV seguem as colunas da grid. O PDF segue o relatório do desktop, com os impostos abaixo
  de cada nota.
- PDF com até 3.000 notas (2.552 notas levaram 37 s no ambiente demo). Seleção de até 300 notas.

## Demo

`demo/dados/faturamento_detalhado.js` cria 8 notas fictícias na empresa 21 (dezembro/2026 e uma venda de 05/01/2027 com
IBS e CBS): compra com diferença, compra com IPI, conhecimento de transporte, venda com ST e FCP e parcela com projeto,
serviço com ISS, cancelada e devolução. Pode rodar de novo sem duplicar.
