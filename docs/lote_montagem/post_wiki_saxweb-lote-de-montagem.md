# SAX Web: lote de montagem

Slug: `saxweb-lote-de-montagem` · Categorias: SAXWEB, Compra / Estoque · **Rascunho (não publicado)**

O lote de montagem junta os produtos que vão ser montados (kits, quadros, conjuntos) a partir dos seus componentes.
Enquanto o lote está **aberto**, nada muda no estoque. Ao **finalizar**, o produto montado entra no estoque do setor
do lote e os componentes saem dele.

**Onde fica:** menu Compra e Estoque > Montagem > Lotes de montagem.

## Listagem

- **Filtros na tela:** busca (nº do lote, pedido, usuário, responsável ou produto), situação (Abertos, Finalizados,
  Todos), setor (inclusive "Sem setor", os lotes automáticos do faturamento), produto, responsável e período pela
  data de abertura ou de finalização. Os filtros ficam guardados ao voltar para a tela; "Limpar" volta ao padrão
  (abertos).
- **Filtro avançado:** monte condições com qualquer campo do lote (pedido, cliente do pedido, quantidades, % produzido,
  produção parcial, sem produtos...) e salve o filtro para você ou para todos. Prontos: Abertos, Finalizados no mês e
  Com produção parcial.
- **Colunas:** escolha as colunas (responsáveis, pedidos, quantidades, % produzido, horas, faturamentos...) e a ordem.
- **Exportar:** planilha (XLSX), CSV e lista em PDF com todos os lotes dos filtros.
- **Relação de lotes** (menu Exportar): um produto por linha, agrupada por lote, produto, cliente ou pedido, com
  subtotais. "Componentes somados" acrescenta a quantidade de cada componente nesses lotes e o estoque atual dele. Sai
  em PDF, Excel ou CSV, com os filtros da tela ou só com os lotes marcados.
- **Imprimir os selecionados** (menu Exportar): a ficha de cada lote marcado (até 10). Escolha se os componentes saem
  por produto, somados no lote ou não saem, e se a ficha mostra o estoque atual e os custos. O sistema lembra as
  últimas opções.
- **Finalizar:** marque até 50 lotes e finalize todos de uma vez. No fim aparece o resultado de cada um.
- **Prévia:** um clique na linha abre ao lado o resumo do lote (datas, setor, responsáveis, produtos com o produzido,
  movimentos de estoque e pedidos). Duplo clique ou Enter abre o lote.
- **Mais ações** (botão ▾ ao lado de "Ver" e no rodapé da prévia): Alterar, Finalizar, Reabrir, Excluir, Componentes
  do lote, Pedidos dos produtos, Movimentação de estoque do lote e Imprimir a ficha.

## Cadastrar

| Campo | Para que serve |
|---|---|
| Setor de origem | Onde o produto montado entra e de onde os componentes saem ao finalizar. Só aparecem os setores das empresas liberadas para você. |
| Data e hora de abertura | Preenchidas com o momento da gravação; alterar exige a permissão 063.11. |
| Produto | O produto a montar (busca de produtos). Pode repetir o produto em outra linha (ex.: para outro pedido). |
| Quantidade | Quantidade a montar, com as casas decimais da empresa do setor (unidade não fracionável só aceita inteiro). |
| Pedido de venda | Opcional: o pedido para o qual o produto é montado. |
| Observação | Texto livre do item. |
| Composição | Vem da engenharia do produto × a quantidade. Pode ajustar as quantidades, tirar ou acrescentar componentes só para este lote, ou "Recalcular pela engenharia". |
| Responsáveis | Quem monta o lote; o mesmo colaborador não se repete. |

## Consultar, finalizar e reabrir

A tela do lote mostra os dados, os produtos com a composição (separado e montado), os movimentos de estoque e o
**Histórico de alterações** (inclusão, alteração, finalização, reabertura e exclusão).

- **Finalizar:** dá entrada no que falta produzir de cada produto e baixa o que falta montar de cada componente, no
  setor do lote. Produto ou componente que controla lote/série pede os lotes na hora.
- **Reabrir:** volta o lote para aberto, como no SAX desktop, **sem estornar o estoque**. Ao finalizar de novo, só o
  que ainda faltar produzir é movimentado.

## Pontos de atenção

- Só lote **aberto** é alterado. Produto que já tem produção (feita pelo SAX desktop), componente montado ou
  lote/série separado não muda nem sai do lote; só a observação.
- **Excluir** só lote aberto e sem produção. Ao excluir vários de uma vez, se algum não puder, **nenhum** é excluído e
  a mensagem lista os que impedem.
- **Finalizar vários lotes:** o lote que pede lote/série, é de "Criar Montagem", é automático, não tem produtos ou não
  tem estoque suficiente continua aberto, com o motivo. Os outros são finalizados normalmente.
- Se a empresa permite estoque negativo, finalizar um lote pode deixar o componente com saldo negativo.
- Na relação, o filtro de produto mostra só as linhas dele, e não os outros produtos do lote.
- Lote **sem setor** é o lote automático do faturamento (parâmetro "Montagem no faturamento" da empresa): aparece para
  todos e já vem finalizado.
- Você só vê os lotes dos setores das empresas liberadas para você (Colaboradores > Liberação de filial).
- Parâmetros da empresa usados: Separar automaticamente a composição do lote de montagem, Montagem no faturamento,
  Permitir estoque negativo e casas decimais (Empresas > Parâmetros da empresa, assunto "Estoque: lote de montagem").
- Permissões (Cadastros > Colaboradores > Permissões de Acesso > Aba Venda e Faturamento > Montagem > 063 - Lotes de
  montagem): 01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios, 07 Finalizar lote, 08 Reabrir lote,
  09 Visualizar custos nos relatórios, 11 Alterar data de abertura do lote. Sem a permissão o botão continua visível e
  o clique mostra o caminho para liberar.

## No celular

A listagem, a prévia (em tela cheia) e o cadastro funcionam a partir de 390px, com os filtros em duas colunas.

Prints (demo): /private/tmp/claude-501/-Users-rodneyfarias-saxweb3-0/e8ea745c-e794-4c0e-aa48-f0e61ead1bcb/scratchpad/lote_montagem/prints/
