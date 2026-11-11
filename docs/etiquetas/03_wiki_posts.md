# Etiquetas no SAX Web — textos dos posts da wiki (fase 1, parte B)

Data: 11/11/2026 · Situação: **rascunho, não publicado**. Publicar no WordPress (https://www.xkeysti.com.br/wiki/wp-admin/)
seguindo o modelo "SAX Web: cadastro de unidades de medida": categoria **SAXWEB** + **Venda / Faturamento**, marcar
**Unrestricted** no quadro "Post Restrito" (WP-Members) e conferir os dois posts deslogado. Prints só no ambiente demo
(`api/demo/`, dados fictícios), nunca da base engepad. Depois de publicar, revisar também os posts de **Parâmetros da
empresa** (assunto "Etiquetas": imprimir ao faturar e modelo) e de **Pedidos** e **Gerenciador de faturamentos** (botão
"Etiquetas" e "Mais ações → Imprimir etiquetas").

---

## Post 1 — SAX Web: configurações de etiquetas

- Título: `SAX Web: configurações de etiquetas` · slug: `saxweb-configuracoes-de-etiquetas` (o mesmo do botão Ajuda)

### Introdução

Nas Configurações de etiquetas você cria e ajusta os **modelos de etiqueta** usados para imprimir etiquetas de
**pedidos**, de **faturamentos (notas)** e das **caixas da separação**. Cada modelo diz o tamanho do papel e da
etiqueta, quantas etiquetas saem por documento e o que vai impresso em cada uma (textos, dados do pedido ou da nota,
códigos de barras, QR Code, logo, linhas e faixas). As etiquetas saem em PDF, no tamanho exato da etiqueta, para conferir
na tela e mandar para a impressora (térmica de rolo ou folha Pimaco).

O SAX Web já traz modelos prontos, iguais em todos os clientes: **Correios 106,36 × 138,11** (pedido e faturamento),
**DANFE simplificado em etiqueta** (NT 2020.004), **Caixa da separação 100 × 70**, **Item do pedido 100 × 50** e
**Endereçamento Pimaco 6183**. Os prontos não mudam de layout: para ter um do seu jeito, use **Copiar**.

**Onde fica:** módulo **Parâmetros** > menu **Parâmetros** > **Configurações de etiquetas**.

### Listagem

- **Buscar**: nome ou descrição do modelo. **Etiquetas de**: pedidos, faturamentos ou caixas. **Quantidade**: uma por
  documento, por volume, por item ou por unidade. **Situação**: ativos (padrão), inativos ou todos. **Tipo**: prontos do
  sistema ou criados pela empresa. Os filtros valem ao digitar e ficam guardados ao voltar para a tela; **Limpar** volta
  ao padrão.
- **Filtro avançado**: monte condições com qualquer campo do modelo (gabarito, tipo de mídia, ajuste, empresa, padrão,
  emissões, última emissão, data de alteração…), salve para usar de novo (só para você ou para todos) e use os filtros
  prontos ("Modelos padrão", "Nunca usados", "Usados nos últimos 30 dias", "Em folha (Pimaco)").
- **Colunas**: escolha e ordene as colunas da grid (vale só para você; "Restaurar padrão" volta ao original).
- **Prévia**: clique numa linha para ver ao lado a **miniatura da etiqueta** com dados de exemplo, a mídia, a quantidade, a
  empresa e quantas vezes o modelo já foi usado. Duplo clique (ou Enter) abre o modelo; ↑/↓ percorre a lista; Esc fecha.
- **Mais ações** (▾ ao lado de "Ver" e no rodapé da prévia): Copiar, Pré-visualizar PDF (dados de exemplo), Folha de
  calibração, Exportar configuração (.json), Tornar padrão, Ativar/Inativar e Excluir.
- **Exportar**: planilha (XLSX), CSV (com as colunas da grid) e relatório em PDF, com todos os modelos dos filtros atuais.
- **Exportar > Configuração para outra base**: gera um arquivo `.json` com os modelos marcados na grid (ou, sem marcar
  nenhum, com os dos filtros atuais), para importar em outra base — veja "Levar modelos para outra base" abaixo.
- **Importar configuração**: cria modelos a partir de um arquivo exportado de outra base.
- **Remover selecionados**: marque as caixas da primeira coluna. É tudo ou nada: se algum modelo já foi usado, nenhum é
  excluído e a mensagem diz quais impedem.

### Cadastrar (Novo modelo ou Copiar)

O mais rápido é **copiar** um modelo pronto (ex.: o dos Correios) e ajustar. "Novo modelo" começa com a etiqueta vazia.

| Campo | Para que serve |
|---|---|
| Nome | Como o modelo aparece na hora de gerar. Único em cada tipo de etiqueta |
| Descrição | Texto livre para lembrar o uso do modelo |
| Etiquetas de | Pedidos, Faturamentos (notas) ou Caixas da separação: define as variáveis disponíveis e em que telas o modelo aparece |
| Quantidade de etiquetas | Uma por documento (× cópias), uma por volume (1/3, 2/3…), uma por item (× cópias do item) ou uma por unidade do item (12 peças = 12 etiquetas). Caixas: uma por caixa |
| Empresa | "Todas as empresas" ou uma empresa: o modelo de uma empresa só serve para os documentos dela |
| Modelo padrão | Já vem escolhido na geração. Um por tipo de etiqueta e empresa: marcar um desmarca o anterior |
| Ativo | Inativo não aparece para gerar |
| Multiplicar pelos volumes do produto | Só no modelo por item: usa os volumes do cadastro do produto (como no SAX desktop) |
| Gabarito | Tamanho pronto: rolos térmicos (Correios primeiro, 100 × 150, 100 × 100, 100 × 70, 100 × 50…) e folhas Pimaco Carta e A4. "Personalizado" pede as medidas |
| Medidas (personalizado) | Tipo (rolo ou folha), largura e altura da etiqueta, colunas, linhas, papel, margens e espaços entre etiquetas, em mm |
| Ajuste horizontal / vertical | Corrige um deslocamento da impressora (de -20 a 20 mm; positivo = direita/baixo). Use a folha de calibração |

**Editor do layout** (tela de 1024 px ou mais):

- Barra de ferramentas: **Texto** (texto fixo com variáveis no meio, ex.: `Pedido {pedido.numero}`), **Variável** (um
  dado sozinho, com texto antes e depois), **Código de barras**, **QR Code**, **DataMatrix**, **Imagem** (logo da empresa
  do documento ou uma imagem PNG/JPG de até 300 KB), **Linha** e **Retângulo** (preenchido = faixa preta para texto
  branco).
- A etiqueta aparece em escala, com **régua em mm** e **grade**. Arraste para mover e puxe as bordas para redimensionar;
  o **ímã** encaixa de 0,5 em 0,5 mm (ou 1 mm, ou desligado). Setas movem 0,1 mm (Shift: 1 mm), Delete exclui, Ctrl+D
  duplica, Ctrl+Z/Ctrl+Y desfazem e refazem. Zoom com − / + e o botão do meio ajusta à área.
- **Variáveis** (à esquerda), por grupo (Pedido, Cliente, Entrega, Item, Volume, Empresa, Textos digitados…), com busca.
  Clique para inserir no campo de texto em que você está ou para criar um elemento com a variável. As de custo têm cadeado
  (sem a permissão de ver custos saem em branco). As "por item" só valem nos modelos de uma etiqueta por item ou por
  unidade.
- **Propriedades** (à direita): posição e tamanho em mm, rotação (0°, 90°, 180°, 270°), fonte (sem serifa, com serifa,
  monoespaçada), tamanho em pontos, negrito, itálico, maiúsculas, alinhamento, posição vertical, o que fazer com texto
  grande (quebrar linhas, reduzir a fonte ou cortar com "…"), máximo de linhas, condensar, cor e **ocultar se vazio**
  (ex.: "Local: {item.local}" não sai quando o produto não tem local). Sem nada selecionado, aparece a lista dos
  elementos (o de cima fica por cima na etiqueta).
- "Dados de exemplo" liga/desliga a troca das variáveis por exemplos.
- **Pré-visualizar PDF**: com dados de exemplo, com a folha inteira ou com um documento real (número do pedido ou
  código da nota). É o PDF de verdade: confira nele antes de imprimir em quantidade.
- **Folha de calibração**: borda, cruz e número de cada etiqueta da mídia, para imprimir e medir.

Ao salvar, o SAX Web confere tudo e lista numa mensagem só o que falta (nome repetido, variável que não existe no tipo
de etiqueta, medida que não cabe no papel…). Elementos que passam da borda da etiqueta são avisados (saem cortados).

### Levar modelos para outra base (exportar e importar)

Um modelo montado para um cliente pode ser levado para a base de outro, sem desenhar de novo.

1. **Exportar**, na base de origem: marque os modelos na grid e use **Exportar > Configuração dos selecionados (.json)**
   (sem marcar nenhum, saem os modelos dos filtros atuais). Para um modelo só, use **Mais ações > Exportar
   configuração** na linha ou na prévia, ou o botão **Exportar configuração** na tela do modelo. O navegador baixa um
   arquivo como `etiqueta-correios-do-cliente.json` (um modelo) ou `etiquetas-3-modelos-2026-11-11.json` (vários).
2. **Importar**, na outra base: em Parâmetros > Configurações de etiquetas clique em **Importar configuração** e escolha
   o arquivo. Antes de gravar, a tela mostra cada modelo do arquivo com o tipo de etiqueta, o tamanho, a quantidade de
   elementos e os avisos, e se ele será **Novo**, **Novo, com outro nome** ou **Recusado** (com o motivo). Confirme em
   **Importar**.
3. No fim, a tela lista os modelos criados (clique no nome para abrir) e os recusados. Confira cada modelo com
   **Pré-visualizar PDF** e a **folha de calibração** antes de imprimir.

O que vai no arquivo: nome, descrição, tipo de etiqueta, quantidade de etiquetas, mídia (gabarito e medidas), o layout
inteiro com as **imagens embutidas** e o ajuste horizontal/vertical. O que **não** vai: empresa, padrão, situação, quem
cadastrou ou alterou, datas e o histórico de uso — isso é de cada base. Os modelos prontos do sistema também podem ser
exportados e entram na outra base como modelos comuns (que podem ser alterados).

### Consultar e alterar

"Ver" mostra o modelo sem edição (com a prévia e a calibração); "Editar" libera as mudanças. Nos modelos prontos do
sistema só mudam **padrão**, **situação**, **empresa** e **ajuste X/Y** — o resto fica bloqueado com o aviso "use Copiar".
A seção **Histórico de alterações** mostra quem alterou, quando e o que mudou (no layout, quais elementos entraram,
mudaram ou saíram); aparece para quem tem a permissão do Log de usuário.

### Pontos de atenção

- **Imprimir em tamanho real**: no diálogo de impressão escolha **Tamanho real** (ou Escala 100%) e margens **Nenhuma**;
  nunca "Ajustar à página". No rolo térmico, o papel configurado no driver da impressora tem de ser o mesmo da etiqueta
  (ex.: 106,36 × 138,11 mm para os Correios). Folhas Pimaco Carta = papel Carta; A4 = papel A4.
- **Medidas das folhas Pimaco**: vieram do fabricante e ainda estão marcadas para conferir; imprima a folha de calibração
  numa folha comum e sobreponha à folha de etiquetas antes de imprimir em quantidade.
- **Saiu deslocado?** Meça com a folha de calibração e corrija o Ajuste horizontal/vertical do modelo.
- **Nome único**: não pode haver dois modelos com o mesmo nome no mesmo tipo de etiqueta (maiúsculas e minúsculas
  contam como iguais).
- **Excluir**: modelo pronto do sistema não é excluído; modelo já usado para gerar etiquetas, ou escolhido em "Imprimir
  etiquetas ao faturar" (Empresas > Parâmetros da empresa), também não — o caminho é **inativar**.
- **Padrão**: um por tipo de etiqueta e empresa. O padrão de uma empresa vale antes do padrão de "Todas as empresas".
  Modelo inativo não pode ser padrão.
- **Trocar o tipo de etiqueta** (pedido ↔ faturamento) muda as variáveis: as que não existirem no novo tipo são apontadas
  ao salvar.
- **Código de barras EAN** com dígito errado não vira barra errada: a prévia e a geração avisam.
- **DANFE simplificado em etiqueta**: o modelo pronto só sai para NF-e **autorizada**; nota cancelada ou sem chave de
  acesso é recusada (nos outros modelos de faturamento isso só gera aviso).
- **Importar nunca altera um modelo que já existe**: cada modelo do arquivo entra como um modelo **novo**, ativo, **sem
  ser padrão** e para **todas as empresas**. Se já existir um com o mesmo nome no mesmo tipo de etiqueta, o novo ganha
  "(importado)" no fim do nome ("(importado 2)", "(importado 3)"... se importar de novo). Depois, ajuste empresa e
  padrão no próprio modelo.
- **Logo da empresa**: o elemento "Logo da empresa" usa a logo cadastrada na base onde a etiqueta é impressa, não a da
  base de origem. Imagens enviadas no modelo (arquivo) vão junto no arquivo exportado.
- **Variáveis que a outra base não conhece** (arquivo de uma versão mais nova do SAX Web): o modelo é importado com um
  aviso e esses campos saem **em branco** no PDF (código de barras ou QR Code sem valor não é impresso). Para salvar uma
  alteração nesse modelo, troque ou remova essas variáveis.
- **Recusados**: o modelo com erro no layout (tipo de elemento desconhecido, medida fora da etiqueta, variável de item
  em modelo que não é por item...) não é importado; os demais do mesmo arquivo são. Se nenhum for válido, nada é gravado.
- **Limites**: arquivo de até **2 MB** e até **50 modelos** por arquivo. Modelos com muitas imagens: exporte em partes.
  O arquivo precisa ser o gerado pelo SAX Web; arquivo de uma versão mais nova pede para atualizar o SAX Web antes.
- **Ajuste X/Y** vai no arquivo, mas a impressora da outra base pode precisar de outro: imprima a folha de calibração.
- **Permissões** (Cadastros > Colaboradores > Busque o Vendedor > Coluna de Ações > Permissões de Acesso > Aba Venda e
  Faturamento > Configurações > **085 - Configurações de etiquetas**): Consultar e Exportar configuração (085.01), Novo,
  Copiar e Importar configuração (085.02),
  Alterar, Ativar/Inativar e Tornar padrão (085.03), Excluir (085.04), Relatórios/Exportar (085.05). Sem a permissão o
  botão continua visível e o clique mostra o caminho para liberar.

### No celular

A listagem, os filtros, a prévia, a exportação e a importação da configuração funcionam no celular. O editor do layout precisa de tela com pelo menos
1024 px; no celular e no tablet em pé o modelo aparece só para ver, com a "Pré-visualizar PDF".

### Prints a capturar (demo, dados fictícios)

1. Listagem com a prévia aberta no modelo "Correios 106,36 × 138,11 - pedido" (miniatura à direita).
2. Barra de filtros com "Etiquetas de: Pedidos" e o painel do filtro avançado aberto (ex.: "Emissões igual a 0").
3. Menu "Exportar" aberto e o relatório em PDF.
4. Menu "Mais ações" de uma linha (Copiar, Pré-visualizar PDF, Folha de calibração…).
5. Diálogo "Copiar modelo" com o nome da cópia.
6. Editor (1400 px): etiqueta dos Correios com um texto selecionado, painel de variáveis com a busca "cliente" e o
   painel de propriedades.
7. Card "Mídia" com o gabarito "Pimaco 6183" e o aviso "conferir medidas"; e com "Personalizado" aberto.
8. Modal do PDF da prévia (com o aviso "Tamanho real / 100%").
9. Folha de calibração em PDF.
10. Mensagem de validação ao salvar (ex.: nome vazio e variável inexistente).
11. Aviso do modelo pronto ("use Copiar") na edição de um modelo do sistema.
12. Exclusão bloqueada (409) de um modelo já usado, com a orientação de inativar.
13. Histórico de alterações aberto (inclusão e alteração do layout).
14. Acesso negado (usuário Carla, sem 085.01) ao abrir a tela.
15. Celular (390 px): listagem e o modelo aberto só para ver.
16. Menu "Exportar" com "Configuração dos 2 selecionados (.json)" e dois modelos marcados.
17. Prévia da importação com um modelo "Novo", um "Novo, com outro nome" e um "Recusado" (arquivo de teste do demo).
18. Resultado da importação com os links dos modelos criados.

---

## Post 2 — SAX Web: geração de etiquetas

- Título: `SAX Web: geração de etiquetas` · slug: `saxweb-geracao-de-etiquetas`

### Introdução

Com os modelos prontos (ou os seus, em Configurações de etiquetas), você gera as etiquetas em PDF a partir dos
**pedidos**, das **notas (faturamentos)** e das **caixas da separação**, confere na tela e imprime. Dá para gerar de
vários documentos de uma vez, informar a quantidade quando o documento não tem volumes, escolher onde começar numa folha
já usada e digitar textos na hora ("Frágil", "Entregar até sexta").

**Onde fica:**

- **Vendas > Pedidos** (e Orçamentos / Ordens de serviço): botão **Etiquetas** no topo (usa os registros marcados na
  grid) ou **Mais ações (▾) > Imprimir etiquetas** na linha; nos pedidos também **Etiquetas das caixas da separação**. Na
  tela do pedido: **Mais ações > Imprimir etiquetas**.
- **Venda e Faturamento > Gerenciador de faturamentos**: botão **Etiquetas** (notas marcadas), **Mais ações > Imprimir
  etiquetas** na linha e o botão **Etiquetas** na tela da nota.
- **Ao faturar**: se a empresa tiver "Imprimir etiquetas ao faturar" ligado, o PDF abre sozinho depois da transmissão da
  NF-e (veja Pontos de atenção).

### Uso passo a passo

1. Marque os documentos na grid (ou use o Mais ações de um só) e clique em **Etiquetas**.
2. **Modelo de etiqueta**: o padrão (da empresa do documento ou de todas) já vem escolhido; troque se quiser. Abaixo
   aparecem a mídia e a regra de quantidade do modelo.
3. **Documentos**: para cada pedido ou nota aparecem o cliente, a cidade e se já teve etiqueta impressa (data e usuário).
   - Modelo **por volume**: a quantidade vem dos volumes do documento; sem volumes, informe em "Etiquetas (volumes)".
   - Modelo **por documento**: informe as **cópias**.
   - Modelo **por item** ou **por unidade**: marque os itens e as cópias de cada item.
   - **Caixas da separação**: marque as caixas (as já faturadas aparecem marcadas como tal).
   - Nota **cancelada** ou **sem chave de acesso** aparece com o selo.
4. **Começar na etiqueta** (modelos em folha): clique na primeira etiqueta livre da folha; as anteriores ficam em branco.
5. **Textos digitados na hora (F0 a F2)**: aparecem quando o modelo usa os textos digitados.
6. Confira a contagem no rodapé (etiquetas e páginas, com os avisos) e clique em **Gerar PDF**.
7. No PDF: **Imprimir**, **Baixar** ou **Abrir em nova aba**. No celular, "Abrir o PDF" abre no visualizador do aparelho.

### Pontos de atenção

- **Tamanho real**: imprima com **Tamanho real / Escala 100%** e margens **Nenhuma**. O lembrete aparece no topo do PDF.
- **Sem volumes**: o SAX Web não inventa quantidade — o campo do documento fica em vermelho até você informar.
- **DANFE simplificado em etiqueta**: só para NF-e autorizada. Nota cancelada ou sem chave de acesso é recusada com a
  lista das notas; desmarque-as ou use outro modelo (ex.: Correios), em que isso só gera aviso.
- **Empresas**: só aparecem documentos das empresas liberadas para você (Colaboradores > Liberação de filial). Modelo de
  uma empresa só gera para os documentos dela.
- **Limite**: até 2.000 etiquetas e 500 documentos por geração; acima disso, gere em partes.
- **Custos** na etiqueta (custo médio, último custo) saem em branco sem a permissão de ver custos (009.11), com aviso.
- **Histórico**: cada geração fica registrada (quem, quando, modelo e quantidade) e aparece como "Impressa em…" na
  próxima vez.
- **Imprimir etiquetas ao faturar**: em **Empresas > Parâmetros da empresa > Etiquetas**, ligue "Imprimir etiquetas ao
  faturar" e escolha o modelo (ou deixe "Modelo padrão de faturamento"). Depois que a NF-e de saída é transmitida pelo
  SAX Web, o PDF abre para conferir e imprimir; nota sem volumes abre a tela de geração para informar a quantidade. A
  impressão direta na impressora térmica, sem o PDF, chega na próxima etapa.
- **Permissões** (Cadastros > Colaboradores > Busque o Vendedor > Coluna de Ações > Permissões de Acesso > Aba Venda e
  Faturamento): pedidos e caixas com **Utilitários > Etiquetas > 322 - Pedidos (322.01)** ou **Venda > 017 > Etiquetas
  (017.27)**; faturamentos com **Utilitários > Etiquetas > 112 - Faturamentos (112.01)** ou **Faturamento > 033 -
  Gerenciador de faturamentos > Etiquetas (033.11)**. Sem nenhuma das duas o botão continua visível e o clique mostra o
  caminho para liberar.

### No celular

O botão Etiquetas e a tela de geração funcionam a partir de 390 px (campos em coluna); o PDF abre no visualizador do
aparelho. A impressão pelo celular depende do aplicativo da impressora e pode não respeitar a escala: prefira imprimir
pelo computador.

### Prints a capturar (demo, dados fictícios)

1. Vendas > Pedidos com três pedidos marcados (43, 51 e 68) e o botão "Etiquetas (3)".
2. Tela de geração com o modelo Correios, o pedido 68 sem volumes em vermelho e a contagem no rodapé.
3. Tela de geração com o modelo Pimaco 6183 e a etiqueta 4 escolhida em "Começar na etiqueta".
4. PDF das etiquetas dos Correios no modal (com o aviso de tamanho real).
5. Gerenciador de faturamentos > Mais ações > Imprimir etiquetas; geração com o DANFE simplificado das notas 2111 a 2113.
6. PDF do DANFE simplificado em etiqueta.
7. Recusa do DANFE para nota sem chave de acesso (mensagem com a nota).
8. Etiquetas das caixas da separação do pedido 43 (caixa 1/3 já faturada) e o PDF.
9. Empresas > Parâmetros da empresa > Etiquetas com "Imprimir etiquetas ao faturar" e a lista de modelos.
10. Acesso negado (usuário Carla, sem 112.01 nem 033.11) ao gerar etiquetas de faturamento.
11. Celular (390 px): tela de geração e o botão "Abrir o PDF".
