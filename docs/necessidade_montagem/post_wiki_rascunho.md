# Texto do post da wiki

Publicado. Revisão de 24/12/2026 com o "Criar Montagem" (aplicar no post depois do envio).

- Título: **SAX Web: Necessidades de montagem**
- Slug: `saxweb-necessidades-de-montagem` (o mesmo de `botao_ajuda()` na tela)
- Categorias: SAXWEB + Compra / Estoque
- Prints (ambiente demo, dados fictícios): `01_listagem_desktop.png`, `02_previa_desktop.png`, `03_lote_gerado_form.png`,
  `04_acrescentar_escolher.png`, `05_trazer_necessidades.png`, `06_listagem_celular.png`, `07_previa_celular.png`
  (gerados por `e2e.js` na pasta de trabalho da tarefa; refazer no demo antes de publicar)

---

## SAX Web: Necessidades de montagem

A tela **Necessidades de montagem** mostra, item a item, os produtos dos pedidos de venda que ainda precisam ser
montados. Para cada item ela desconta o que já existe no estoque do setor, o que já está sendo montado e o que já está
num lote de montagem para aquele pedido, e sugere quanto montar. Com os itens marcados, você gera um lote de montagem
novo ou acrescenta os itens a um lote que ainda está aberto.

**Onde fica:** Compras e Estoque > Montagem > Necessidades de montagem. Também dá para chegar pelo botão
**Trazer necessidades** do formulário do lote de montagem.

### Listagem

Cada linha é um item de um pedido (o pedido e o número do item, o cliente e a situação do pedido). As colunas:

| Coluna | O que mostra |
|---|---|
| Pedido | Número do pedido, item, ID interna, cliente e a situação (em aberto, faturado em parte ou orçamento); selos "destacado" e "pronta entrega" quando for o caso |
| Previsão | Previsão de entrega do pedido e a data do pedido |
| Produto | Descrição, complemento do item, código, referência e o setor do pedido; selo "sem composição" quando o produto não tem componentes, e "composição do pedido" quando o item tem composição própria |
| Un. | Unidade do produto (as quantidades estão sempre na unidade principal do produto) |
| Não faturado | Quanto do item ainda não foi faturado (ou o separado, quando é maior) |
| Estoque real | Estoque real do produto no setor do pedido, pela fórmula configurada em Parâmetros do sistema |
| Montando | O que falta produzir nos lotes de montagem abertos do setor |
| Mínimo | Estoque mínimo do produto no setor (ou o do cadastro do produto) |
| Já em lote | O que falta produzir nos lotes abertos **deste pedido e item** |
| Necessidade | Quanto falta montar para o item; abaixo, o estoque **disponível** para ele |
| Montar | Quantidade que vai para o lote. Começa com a necessidade e pode ser alterada na própria linha |

**Colunas:** o botão **Colunas** mostra ou esconde colunas e muda a ordem delas. Além das colunas da tabela, você pode
incluir falta do item, disponível, ID interna, datas do pedido e de cadastro, empresa, setor, vendedor, transportadora,
pronta entrega, cliente, cidade/UF, código, referência, descrição reduzida, complemento, grupo, subgrupo, marca e tipo
do produto. A escolha vale só para você, e **Restaurar padrão** volta às colunas de início. Pedido, Produto e Montar
ficam sempre na lista.

**Filtros** (ficam guardados enquanto a aba estiver aberta; **Limpar** volta ao padrão): busca por pedido, ID interna,
cliente, produto ou referência; **Setor de origem**; **Pedidos** (em aberto e faturados em parte, só em aberto, só
faturados em parte ou pedidos e orçamentos); **Empresa** (todas, "(qualquer)" para pedidos sem empresa, ou uma das
empresas liberadas para você); **Cliente**; **Vendedor**; datas do pedido e de cadastro, com os botões **90 dias** e **1 ano** para os pedidos mais recentes; e as opções **Considerar
estoque e montagens** (ligada), **Só produtos acabados** (ligada) e **Só pedidos destacados**.

**Filtro avançado:** combine condições com campos do pedido, do cliente, do produto e da conta (por exemplo, "previsão de
entrega vencida" e "necessidade maior que 10"). A quantidade de itens aparece antes de aplicar, e o filtro pode ser
salvo só para você ou para todos. O menu ▾ ao lado do botão traz filtros prontos: com necessidade, previsão vencida, sem
previsão, pronta entrega, produtos sem composição e composição personalizada no pedido.

**Exportar:** planilha Excel (XLSX), CSV e relatório em PDF **por pedido** (cabeçalho com cliente, cidade/UF,
transportadora e previsão) ou **por produto** (os pedidos de cada produto e o total a montar). Com itens marcados, só eles saem; sem
marcação, todos os itens dos filtros. As quantidades alteradas na coluna Montar entram no arquivo. O Excel
e o CSV saem com as colunas da sua lista, sempre com Montar e a quantidade sugerida.

### Como a necessidade é calculada

1. **Falta do item** = não faturado − já em lote para este pedido e item.
2. Com **Considerar estoque e montagens**, o estoque do produto no setor do pedido (mais o que está sendo montado sem
   pedido, menos o estoque mínimo) é distribuído entre os itens dos pedidos **da previsão de entrega mais antiga para a
   mais nova** (sem previsão por último). Cada pedido consome o estoque uma vez só: dois pedidos do mesmo produto não
   contam o mesmo estoque.
3. **Necessidade** = falta do item − estoque disponível para ele (nunca negativa).

Pedidos que os filtros escondem (outro cliente, outro vendedor, outra data ou o filtro avançado) continuam consumindo o estoque, para a conta
não ficar otimista. Sem a opção **Considerar estoque e montagens**, a necessidade é a falta do item.

### Prévia do item

Clique na linha (ou em **Ver**) para abrir a prévia ao lado: os dados do pedido, **a conta passo a passo**, a
**composição** que será usada (a personalizada do item do pedido, quando houver, ou a da engenharia do produto) com o
estoque de cada componente no setor — em vermelho o que falta — e os **lotes abertos** do produto. Use ↑/↓ para passar
pelos itens e Esc para fechar.

### Gerar um lote

1. Escolha o **Setor de origem** no filtro (o lote é de um setor só).
2. Marque os itens e confira a coluna **Montar**.
3. Clique em **Gerar lote**. O formulário do lote novo abre já preenchido com o setor, os produtos, o pedido e o item de
   cada um e a quantidade. Revise e clique em **Salvar**.

A composição de cada produto vem da composição personalizada do item do pedido, quando o pedido tem uma; senão, da
engenharia do produto, multiplicada pela quantidade. Itens com Montar zerado ficam de fora. Se algum
produto não tem composição, a tela avisa e pergunta se você quer continuar.

### Acrescentar a um lote aberto

Marque os itens, abra o menu ▾ ao lado de **Gerar lote** e escolha **Acrescentar a um lote aberto**. Escolha o lote
na lista dos lotes abertos do setor: o formulário do lote abre com os itens acrescentados. Se o lote já tem o mesmo
produto para o mesmo pedido e item, a quantidade dele é trocada pela nova (como no SAX desktop). Revise e salve.

### Trazer necessidades pelo lote de montagem

No formulário do lote (novo ou alterar), escolha o setor e clique em **Trazer necessidades**. Abre a mesma consulta,
só com os pedidos do setor do lote; os itens com necessidade já vêm marcados. Ajuste o Montar e clique em **Trazer
marcados**.

### Criar Montagem

Use quando o cliente comprou os componentes, mas a nota sai com um produto montado (um sistema ou um kit).

1. Marque os itens do pedido que formam o produto. Para ver componentes que não são produtos acabados, desligue
   **Só produtos acabados**.
2. Abra o menu ▾ ao lado de **Gerar lote** e escolha **Criar Montagem com os itens marcados**.
3. Confira o produto montado (vem sugerido o último usado), a quantidade e o setor, e clique em **Abrir o lote**. Os itens
   passam a mostrar o selo **Criar Montagem** com o número do lote.
4. Quando a montagem terminar, finalize o lote. Os itens saem do pedido, o produto montado entra no lugar com o mesmo
   valor, e o estoque dos dois é movimentado.

Se o total do pedido mudar por causa dos impostos, ou se faltar alguma regra fiscal, a tela mostra a diferença e só grava
depois que você confirma. As parcelas do pedido não são alteradas.

Os itens precisam ser do mesmo pedido, aprovado, ainda sem faturamento e fora de outro lote aberto. Entra sempre a
quantidade inteira de cada item.

### Pontos de atenção

- **O lote é de um setor só**: para gerar ou acrescentar, escolha o setor de origem no filtro. Itens de pedidos de outro
  setor não entram.
- **Pedido sem setor**: aparece só com "Todos os setores" e, nele, o estoque não entra na conta.
- **Já em lote**: o que já foi mandado para lote para o mesmo pedido e item é descontado. Ao gerar o lote, a
  necessidade daquele item cai na próxima consulta (a tela refaz a conta ao abrir).
- **Produto sem composição**: ao finalizar o lote, o produto montado entra no estoque e nenhum componente sai. Informe a
  composição no cadastro do produto ou no formulário do lote.
- **Criar Montagem e o pedido**: o pedido só muda quando o lote é finalizado. Se o pedido for alterado antes disso, a
  finalização é recusada e explica o que não bate. Acerte o pedido, ou exclua o lote e crie a montagem de novo.
- **Reabrir um lote de Criar Montagem** não devolve os itens ao pedido nem estorna o estoque. Se precisar voltar atrás,
  altere o pedido.
- **Lote aberto no SAX desktop com "Criar Montagem"**: pode ser finalizado no SAX Web, com a mesma troca no pedido.
- **Montar** aceita só número inteiro quando a unidade do produto não é fracionável, e no máximo as casas decimais da
  quantidade configuradas na empresa (Empresas > Parâmetros da empresa).
- **Separação automática**: se a empresa do setor separa automaticamente a composição dos lotes, os componentes sem
  controle de lote/série já nascem separados também nos lotes gerados por aqui.
- **Orçamentos**: só entram com a opção "Pedidos e orçamentos", e consomem o estoque junto com os pedidos, pela
  previsão.
- **Visibilidade**: você vê os pedidos dos setores e das empresas liberadas para você (Colaboradores > Liberação de
  filial).
- **Permissões** (Cadastros > Colaboradores > busque o colaborador > Permissões de Acesso > aba Venda e Faturamento >
  Montagem):
  - consultar a tela: **335 - Necessidades de montagem > Acessar (335.01)**;
  - gerar lote e criar montagem: **063 - Lotes de montagem > Novo (063.02)**;
  - finalizar o lote: **063 - Lotes de montagem > Finalizar lote (063.07)**;
  - acrescentar a um lote aberto: **063 - Lotes de montagem > Alterar (063.03)**;
  - exportar e relatório em PDF: **063 - Lotes de montagem > Relatórios (063.05)**.
  Sem a permissão, o botão continua aparecendo e o clique mostra o caminho para liberar.

### No celular

Os filtros ficam em duas colunas e a grid mostra o pedido e o produto; toque no **+** da linha para ver as demais
colunas (necessidade e Montar) e toque na linha para abrir a prévia em tela cheia. Os botões **Gerar lote** e
**Exportar** ficam no topo.

---

## Notas técnicas (não publicar)

- API: `GET /necessidade_montagem` (lista calculada, cache de 60 s; `recalcular=1` refaz), `GET /necessidade_montagem/opcoes`,
  `GET /necessidade_montagem/item/:pedido/:sequencia` (prévia). Conta pura em `services/compras/necessidade_montagem.js`
  (testes em `test/compra/necessidade_montagem.test.js`).
- Gerar/acrescentar não têm rota própria: o front leva os itens ao formulário do lote (`sessionStorage`
  `lote_montagem_necessidades`) e grava pelo `POST`/`PUT /lote_montagem`. `prepararGravacao` passou a ler a composição
  personalizada do item (`comp_orca`) quando há pedido + sequência e não vem composição; `comp_orca.QUANTIDADE` é o total
  do item (como `funSubEmPed`/`PedVendaSubProd` do desktop), então por unidade = QUANTIDADE ÷ (quantidade do item × fator).
  O "Enviar" do `NecProducao.pas` multiplicava esse total pelo Montar (defeito do desktop, não portado).
- "Já em lote" = Σ(QTDE − PRODUZIDO) dos lotes abertos com o mesmo PEDIDO e SEQUENCIA (qualquer setor); esses lotes não
  entram no "montando livre" do setor. "Livre" = estoque real da fórmula sem as partes `venda` (e `orcamento`, com
  orçamentos) e `montagem`, quando a fórmula as tem: cada pedido e cada lote entram item a item.
- Diferenças do desktop: estoque por setor do pedido (o desktop somava todos os setores do usuário); estoque consumido
  uma vez por produto pela previsão (o desktop repetia a mesma necessidade em todos os itens do produto); sem a opção de
  estoque, o mínimo não é somado; filtro de data sem padrão (o desktop abria em hoje).
