# Cadastro de projetos no SAX Web — levantamento e proposta

Data: 20/11/2026. **Este documento só levanta e propõe.** Nada foi alterado em código, banco ou desktop.

Pedido: "Crie também o cadastro de projetos no SAXweb".

Fontes:
- Desktop: `../newsax/Forms And Units/PROJETO/` e `../newsax/Forms And Units/u_menuprojetos.pas` (arquivos latin1; a pasta `PROJETO` é idêntica no ramo develop e no ramo em uso no momento da leitura). As linhas citadas são as do arquivo original.
- Permissões do desktop: `../newsax/Resources/Permissoes/PERMISSOES.xml` (CP850) e `*-TREEVIEW.TRV`.
- Banco: `engepad_*` e `demo_*` no MySQL local (contêiner `mysql56`, porta 3307). Só consultas de leitura e contagens; nenhum dado de cliente copiado.
- API (`../api`) e SAX Web (`../saxweb3.0`): estado atual.

Artefato "Refatoração SAX Web": form do desktop **`TFRM_ConsultaProjeto`** (cadastro `TFRM_CadastroProjeto`), rota web **`financial/projects`**. A situação no artefato não foi conferida (sem acesso nesta tarefa).

---

## 0. Resumo

- **O cadastro de projetos já existe no SAX Web**: Financeiro > Cadastros > **Projetos (obras)** (`financial/projects`, permissão 1023, post da wiki `saxweb-cadastro-de-projetos-obras`, id 5867), criado em 2026 com o essencial para o projeto servir de **obra** nas contas a pagar e nas alçadas. Ele grava a mesma tabela do desktop (`publico.projeto`). Também existe Financeiro > Cadastros > **Atividades do projeto** (1033).
- **O que falta** é quase todo o "gerenciamento de projeto" do desktop: status, fornecedor, identificador, esforço/custo/receita (estimado × real), justificativa/premissas/restrições, **interessados**, **clientes vinculados**, **cidades**, "outras informações" (grupos, simulador, data de aprovação, estimativas) e as abas de consulta (resumo financeiro, despesas, receitas, orçamentos/pedidos). Na listagem faltam a **prévia** e o **Mais ações**.
- **O módulo Gerenciamento de Projetos (7) da web não tem o cadastro no menu**: só "Tela Inicial" (dashboard) e Cadastros > Colaboradores. Quem entra pelo módulo de Projetos não acha o cadastro.
- **Recomendação geral**: **refazer e completar a tela existente** (mesma rota, mesma API, mesma permissão 1023), sem criar outra tela de projetos; colocá-la também no menu do módulo Gerenciamento de Projetos.
- **Banco**: tabela principal sem índices além da PK; tabelas filhas (`projeto_interessado`, `projeto_cidades`, `projeto_cliente`) sem índice no projeto e sem unicidade; 44 interessados órfãos (projeto excluído pelo desktop) e 4 pares repetidos.

---

## 1. Desktop

### 1.1 Telas do módulo Gerenciamento de Projetos (`u_menuprojetos.pas`)

| Menu | Form | Linha | Permissão |
|---|---|---|---|
| Dashboard Gerencial | navegador (URL do BI) | 216 | — |
| **Projetos** | `TFRM_ConsultaProjeto` (`forms_consulta/u_consultaprojeto.pas`) → `TFRM_CadastroProjeto` (`forms_cadastro/u_cadastroprojeto.pas`) | 199 | **nenhuma** (só o acesso ao módulo) |
| Atividades do Projeto | `TFRM_ConsultaProjetoAtividades` | 193 | nenhuma |
| Resumo dos Projetos | `TFRM_ConsultaResumoProjeto` | 211 | nenhuma |
| Relatório Financeiro | `TFrmRelatorioProjetos` (`forms_relatorio/u_relatorioprojetos.pas`) | 248 | nenhuma |
| Parâmetros do Resumo do Projeto | `TFRM_ProdutosParaResumoProjetos` | 225 | nenhuma (390.01 comentado, l. 229) |
| Simulação | `TFRM_ConsultaProjetoSimulador` | 205 | nenhuma |
| Cadastro atividades (tipos) | `TFRM_ConsultaCadAtividade` | 242 | nenhuma |
| Repasse Financeiro | `TFrmRepasseFinanceiroProjetos` | 270 | 408.01 a 408.07 |
| Relatório de Projetos | `TFRM_RelProjetos` (`forms_relatorio/u_relprojetos.pas`) | 259 | nenhuma |

### 1.2 Cadastro (`forms_cadastro/u_cadastroprojeto.dfm` / `.pas`) — tabela `publico.projeto`

Cabeçalho:

| Campo na tela | Coluna | dfm | Regra |
|---|---|---|---|
| Nome do Projeto | `DESCRICAO` varchar(100) | 37-47 | obrigatório (`ValidaCampoLabel`, pas 904); Enter grava (pas 1413) |
| Status | `LIG_ID_STATUS` → `publico.cad_status` com `STATUS_PROJETO = "True"` | 52 (combo) | lista carregada em `CarregarStatus` (pas 1200-1226); sem status, abre no primeiro (pas 1448-1451). **Não dá para criar projeto sem ao menos um status de projeto cadastrado** (consulta, pas 885-903) |
| Ativo | `ATIVO` S/N | 2981-2995 | combo Sim/Não (pas 924) |
| Identificador | `IDENTIFICADOR` int(2) | 2264-2290 | livre |
| Cliente | `LIG_ID_CLIENTE` | 2293-2307 | frame de cliente |
| Responsável | `LIG_ID_RESPONSAVEL` → `cad_vend` | 2938-2953 | obrigatório com o parâmetro `OBRIGATORIO_RESPONSAVEL_PROJETO` (pas 908-913) |
| Fornecedor | `FORNECEDOR_ID` → `cad_forn` | 2960-2974 | frame de fornecedor |
| Esforço (horas) estimado / real | `ESFOR_ESTIMADO`, `ESFOR_REAL` decimal(5,2) | 62-160 | digitação |
| Custo R$ estimado / real | `CUST_ESTIMADO`, `CUST_REAL` float | 164-248 | digitação |
| Receita % estimado / real | `RECE_ESTIMADO`, `RECE_REAL` float | 252-336 | digitação (rótulo "%") |
| Prazo: início/fim estimado e real | `DATA_INICIO_ESTIMADO`, `DATA_FIM_ESTIMADO`, `DATA_INICIO_REAL`, `DATA_FIM_REAL` | 2314-2846 | sem validação (as obrigatórias estão comentadas, pas 905-906) |

Abas (`PageRestricoes`, dfm 340):

| Aba | Conteúdo | Gravação |
|---|---|---|
| Descrição (dfm 355) | `OBS_DESCRICAO` (memo) | campo |
| Interessados (dfm 371) | colaboradores (`projeto_interessado`: `LIG_ID_PROJETO`, `LIG_ID_COLABORADOR`) | insere/remove na hora em edição (pas 448-554); na inclusão grava depois do projeto (pas 930-955); sem conferir repetido |
| Justificativa (dfm 575) | `JUSTIFICATIVA` blob **RTF** (`TRxDBRichEdit`, com barra de formatação) | campo |
| Premissas (dfm 759) | `PREMISSA` blob RTF | campo |
| Restrições (dfm 943) | `RESTRICOES` blob RTF | campo |
| Clientes Vinculados (dfm 1127) | `projeto_cliente` (`LIG_ID_PROJETO`, `LIG_ID_CLIENTE`) | como interessados (pas 478-630, 957-982) |
| Outras informações (dfm 1323) | `QTDE_CLIENTE_ESTIMADO`, `FATURAMENTO_ESTIMADO`, grupo de clientes `LIG_ID_GRUPO_CLIENTE` (`redes_grupos`), grupo de produtos `LIG_ID_GRUPO_PRODUTO` (`cad_pgru`), simulador `LIG_ID_SIMULADOR` (`projeto_simulador`), `DATA_APROVACAO` (aprovação/assinatura), centro de custo `ID_CENTROCUSTO` | campos |
| Cidades (dfm 1931) | `projeto_cidades` (`ID_PROJETO`, `CODIGO_IBGE`) | apaga tudo e regrava ao salvar (pas 989-1005); com `PROJETO_CIDADES_IGUAIS = N`, a cidade não pode estar em outro projeto (pas 639-655); não repete na lista (pas 657) |
| Descrição (antiga) | `TabDescricaoOld`, oculta (pas 1432) | — |

Gravação: `DATA_CADASTRO` = hoje e `ID_PROJETO` por auto incremento na inclusão (pas 916-923); log do desktop "PROJETO NOVO/ALTERAÇÃO CÓD" (pas 985-987). `OBS_GERAL` existe na tabela, mas não aparece em nenhuma tela.

### 1.3 Consulta (`forms_consulta/u_consultaprojeto.dfm` / `.pas`)

- Grid (dfm 29-72): código, descrição, início/fim estimado, início/fim real, registro (data de cadastro), ativo, cliente.
- Filtro (`u_filtroConsultaProjeto`, pas 688-782): ativos (marcado = só ativos; **desmarcado = só inativos**, não "todos"), texto (código ou descrição), cliente, intervalos de início/fim estimado e real. SQL montado concatenando o texto digitado.
- Abas abaixo da grid (dfm 132-3715), do projeto selecionado:
  - Resumo (oculta, `tshResumoOld`), com totais de orçamentos/pedidos faturados e não faturados, produtos, vendas, pago/a pagar, recebido/a receber, saldo (`SubConsultaResumo`, pas 546-648; regras em `uProjetosUtils.pas`);
  - Tarefas/atividades; Interessados; Clientes vinculados;
  - **Despesas** (`ct_pagar` do projeto por data de lançamento, pas 784-800) e **Receitas** (`ct_receb`, pas 802-823) — sem filtro de empresa;
  - **Orçamentos / Pedidos / Faturamentos** (`cad_orca` do projeto, `u_dm_projeto.pas` 733-925);
  - Outras informações; Cidades.
- **Não há PopupMenu** na consulta. Botões: Novo (exige status de projeto, pas 885), Alterar, Excluir, Imprimir.
- **Excluir** (pas 850-856 → `Tdm_padrao.RemoverRegistro`, `PEDAGOGICO/forms_padrao/u_dm_padrao.pas` 88-118): só pede confirmação e apaga o projeto, **sem conferir uso** e sem apagar interessados/cidades/clientes vinculados (defeito: deixa órfãos — ver 3.2).
- **Imprimir** (pas 858-866) abre o Relatório de projetos (`u_relprojetos`): projeto, opções de atividades, lançamentos sem atividade, interessados, grupo de clientes/produtos, situação, equipe/resumo/relação de vendas, produtos, resumo previsto/realizado e financeiro, filtro por data de lançamento, nome do cliente/fornecedor (razão/fantasia), "modelo 2"; arquivos `relatorioDeProjetos.fr3` / `relatorioProjetoModelo2.fr3` (pas 102-182).
- Relatórios especiais (`relatorio_formularios`, menu do Imprimir, pas 998-1101): na engepad, `FRM_ConsultaProjeto` tem "Relatório de Projetos Realizados" (`projetosRealizados.fr3`).

### 1.4 Parâmetros lidos

| Parâmetro | Nível | Onde | Efeito | Catálogo da API |
|---|---|---|---|---|
| `OBRIGATORIO_RESPONSAVEL_PROJETO` | sistema (`principal.parametros`) | cadastro pas 908 | responsável obrigatório | já está (assunto Projetos), aplicado na web |
| `PROJETO_CIDADES_IGUAIS` | sistema | cadastro pas 639 | "N" = cidade em um só projeto | já está, com "só no desktop" |
| `PRODUTOS_PARA_RESUMO_PROJETOS` | sistema | `uProjetosUtils.pas` 112, 133, 171; tela `uProdutosParaResumoProjetos.pas` 89/282 | resumo conta só os produtos com `cad_prod.SELECIONADO_RESUMO_PROJETOS = S` | **não está** |
| `EXIGIR_EMPRESA` + `ZCAD_EMPRFILIAL` | sistema / empresa | Relatório financeiro (`u_relatorioprojetos.pas` 394) | empresa do relatório | `EXIGIR_EMPRESA` já está (outro assunto) |
| `PROJETO_OBRIGATORIO`, `ATIVIDADE_OBRIGATORIA` | sistema | orçamento (Vendas) | projeto/atividade obrigatórios no orçamento | já estão (Vendas) |

### 1.5 Permissões

- O desktop **não confere permissão** no cadastro/consulta de projetos (só o acesso ao módulo). O único código do módulo é **408 - Repasse Financeiro de Projetos** (`PERMISSOES.xml` 2369-2378; `PROJETOS-TREEVIEW.TRV` tem só ele).
- O SAX Web criou **1023 - Projetos (obras)** (.01 Consultar, .02 Novo, .03 Alterar, .04 Excluir, .05 Relatórios) e **1033 - Atividades do projeto** (mesmas funções), já no `PERMISSOES.xml` (3312-3319, 3384-3391) e no `FINANCEIRO-TREEVIEW.TRV` (linhas 28-29), scripts `../api/scripts_banco/script_projetos_permissoes.sql` e `script_projeto_atividades.sql`.

---

## 2. O que a web já tem

### 2.1 Telas e arquivos

| Peça | Arquivo |
|---|---|
| Rotas | `app/Config/Routes.php` 438-450 (grupo Financeiro) |
| Controller | `app/Controllers/Financial/Projects.php` (index/create/edit/view/exportar, `semPermissao()`) |
| Views | `app/Views/financial/projects/index.php`, `form.php` |
| JS | `public/dist/js/financial/projects/index.js`, `utils/listagem.js`, `form/principal.js` (+ create/edit/view) |
| API | `../api/routes/geral/projeto.js`, `controllers/geral/projeto.js`, `projeto_filtros.js`, model `models/geral/projeto.js` |
| Menu | `admin_sidebar.php` 1183 (Financeiro > Cadastros); **não aparece no módulo 7** (`admin_sidebar.php` ~1729-1762) |
| Busca compartilhada | `helpers/buscas/financeiro.js` (`configBuscaProjeto`, `textoProjeto`), usada em 11 telas |
| Modal antigo | `general/projects/utils/datatable.js`, ainda importado por `financial/billings/entry_note.js` |
| Log de usuário | `UserLog::CADASTROS['projeto']` |
| Teste de tela | `tests/telas/rotas.js` 150 |

### 2.2 Campo a campo (desktop × web)

| Desktop | Web | Situação |
|---|---|---|
| Nome do projeto | Descrição (obrigatória, até 100, sem repetir sem diferenciar maiúsculas) | igual, com unicidade nova |
| Ativo | "Projeto ativo" | igual |
| Cliente | Cliente (busca compartilhada) | igual |
| Responsável (+ parâmetro) | Responsável (busca de colaborador, `GET /projeto/regras`) | igual |
| Centro de custo | Centro de custo | igual |
| Prazos (4 datas) | Prazos, com "fim não antes do início" | igual + validação |
| Aba Descrição (`OBS_DESCRICAO`) | Observação (recolhível), cp1252 | igual |
| — | Implantação: visita técnica, survey, projeto concluído (colunas novas, `script_projeto_vt_survey.sql`) | só web |
| — | Código no ProJuris (`PROJURIS_ID`) | só web |
| — | Atividades do projeto (lista + atalhos) | resumo da tela 1033 |
| Status | — | **falta** |
| Identificador | — | **falta** |
| Fornecedor | — | **falta** |
| Esforço, custo e receita estimado/real | — | **falta** (`RECE_ESTIMADO` está no model, só para ordenação) |
| Justificativa, Premissas, Restrições (RTF) | — | **falta** |
| Interessados | — | **falta** |
| Clientes vinculados | — | **falta** |
| Cidades (+ `PROJETO_CIDADES_IGUAIS`) | — | **falta** |
| Outras informações (qtde clientes, faturamento estimado, grupos, simulador, data de aprovação) | — | **falta** |

A API, ao alterar, mantém os campos que a tela não envia (bom: não apaga o que o desktop gravou).

### 2.3 Padrão do CLAUDE.md na tela atual

| Recurso | Situação |
|---|---|
| Visual / cabeçalho | ok, mas sem `.tn-titulo` com subtítulo; "Remover selecionados" está no cabeçalho, não junto da grid |
| Filtros na tela (busca, situação em segmentos, `sessionStorage`, Limpar, resumo) | ok |
| Colunas escolhidas (`grid_preferencia` `projetos`) | ok |
| Filtro avançado + filtros salvos (`filtro_salvo` `projetos`) | ok |
| Seleção múltipla, exclusão em lote tudo-ou-nada com 409 | ok |
| Exportação XLSX/CSV/PDF no servidor, >1.000 em segundo plano | ok |
| Permissões que não ocultam (1023) | ok |
| Auditoria (`utils/auditoria.js`) + histórico na tela | ok (só os campos da tela) |
| Filiais | ok nos números de movimento (cadastro compartilhado) |
| Parâmetros no catálogo | parcial (falta `PRODUTOS_PARA_RESUMO_PROJETOS`) |
| **Prévia do registro** | **falta** (cadastro com movimento: obrigatória) |
| **Mais ações** | **falta** |
| Post da wiki | existe (5867); precisa revisão quando a tela mudar |
| Celular | não conferido nesta tarefa |

### 2.4 Outras telas do módulo

- Atividades do projeto: existe (1033). Os **tipos de atividade** (`projeto_cadatividade`) só têm `GET /projeto_atividade/tipos`; não há cadastro na web.
- Resumo dos projetos, Simulação, Repasse financeiro (408), Relatório financeiro, Relatório de projetos, Parâmetros do resumo: **não existem na web**. O dashboard do módulo 7 (`project/home`) lista projetos e contas, mas não substitui essas telas.

---

## 3. Revisão do banco (engepad local; demo com 11 projetos)

### 3.1 `publico.projeto` (1.291 registros; 1.249 ativos, 42 inativos)

- PK `ID_PROJETO` (auto incremento). Índice só em `PROJURIS_ID`. **Sem índice** em `DESCRICAO` (busca e conferência de repetido), `LIG_ID_CLIENTE` (filtro por cliente), `LIG_ID_RESPONSAVEL`, `ATIVO`. Sem gatilhos. latin1.
- Colunas `NOT NULL DEFAULT 0` no desktop: `LIG_ID_CLIENTE`, `LIG_ID_GRUPO_CLIENTE`, `LIG_ID_GRUPO_PRODUTO`, `QTDE_CLIENTE_ESTIMADO`, `FATURAMENTO_ESTIMADO`, `LIG_ID_SIMULADOR`; `DATA_APROVACAO NOT NULL DEFAULT '0000-00-00'`.
- Descrições repetidas (sem diferenciar maiúsculas): 6 grupos, 12 registros (ficam; a API já impede novas).

| Vínculo | Preenchidos | Zerados | Nulos | Órfãos |
|---|---|---|---|---|
| `LIG_ID_CLIENTE` → `cad_clie` | 566 | 725 | 0 | **1** |
| `LIG_ID_RESPONSAVEL` → `cad_vend` | 103 | 0 | 1.188 | 0 |
| `ID_CENTROCUSTO` → `principal.centro_custo` | 0 | 932 | 359 | 0 |
| `FORNECEDOR_ID` → `cad_forn` | 0 | 1 | 1.290 | 0 |
| `LIG_ID_STATUS` → `publico.cad_status` | 249 | 0 | 1.042 | 0 (1 aponta para status que não é de projeto) |
| `LIG_ID_GRUPO_CLIENTE` / `LIG_ID_GRUPO_PRODUTO` / `LIG_ID_SIMULADOR` | 1 / 0 / 0 | resto | — | 0 |

Uso dos campos que faltam na web (engepad): esforço/custo/receita 0; identificador 1; qtde clientes 0; faturamento estimado 1; data de aprovação 0; justificativa 2; premissa 0; restrições 0; `OBS_DESCRICAO` 2; `OBS_GERAL` 0. Status de projeto cadastrados em `cad_status`: 1 (de 9). **A base de teste quase não usa o gerenciamento de projeto**; antes de decidir os campos convém medir numa base que usa o módulo (há relatórios próprios de dois clientes no desktop).

Movimento ligado a projeto: 5.483 contas a pagar (921 projetos, **8 órfãs**), 5.233 a receber (1.121 projetos, **7 órfãs**), 2.118 orçamentos/pedidos (871 projetos, **7 órfãos**), 152 rateios, 3 lançamentos de conta. 1.259 dos 1.291 projetos têm lançamento. Índices em `ct_pagar.ID_PROJETO`, `ct_receb.ID_PROJETO`, `cad_orca.ID_PROJETO` e `projeto_atividades.LIG_ID_PROJETO` existem. As colunas `ID_PROJETO` dessas tabelas aceitam NULL.

### 3.2 Tabelas filhas

| Tabela | Registros | Chave/índices | Unicidade | Órfãos / repetidos |
|---|---|---|---|---|
| `projeto_interessado` | 1.321 | só PK | não | **44 órfãos de projeto** (excluídos pelo desktop); **4 pares repetidos** (projeto, colaborador); colaborador órfão 0 |
| `projeto_cidades` | 68 (62 cidades) | só PK | não | 0 órfãos, 0 repetidos; IBGE órfão 0 |
| `projeto_cliente` | 1 | só PK | não | 0 |
| `projeto_atividades` | 7 | PK + projeto + ProJuris | — | 0 órfãos |
| `projeto_resumo_itens` | 0 | FK para `projeto_resumo` (CASCADE) | — | — |
| `projeto_simulador` | 0 | PK | — | — |

### 3.3 Front × API

- O formulário envia `descricao, cliente_id, responsavel_id, centro_custo_id, observacao, ativo, datas, projuris_id`; a API lê os mesmos nomes. OK.
- O `GET /projeto/:id` devolve os nomes dos vínculos no formato usado pelos campos de busca. OK.
- A API não grava `DATA_APROVACAO`/demais colunas `NOT NULL` na inclusão, mas os padrões do banco cobrem.
- **Exclusão**: a API trata interessados, cidades, clientes vinculados e itens de resumo como "uso" que bloqueia (409). Como quase todo projeto tem interessado (1.321 para 1.291 projetos), **na prática quase nenhum projeto pode ser excluído pela web**, mesmo sem movimento.

---

## 4. Decisões (para aprovação)

1. **Tela nova ou refazer a existente.** Recomendação: **refazer e completar a tela existente** Financeiro > Cadastros > Projetos (obras) (mesma rota `financial/projects`, mesma API `/projeto`, mesma permissão 1023, mesmo post da wiki). Criar outra tela duplicaria regras e a busca compartilhada.
2. **Menu do módulo Gerenciamento de Projetos (7).** Hoje só tem Tela Inicial e Colaboradores. Proposta: incluir "Cadastros > Projetos" e "Cadastros > Atividades do projeto" no menu do módulo 7. Opções: (a) **rotas `project/projects*` apontando para o mesmo controller**, para o menu ficar marcado no módulo certo (recomendado); (b) link direto para `financial/projects` (troca o menu lateral para o Financeiro ao abrir).
3. **Nome da tela.** Hoje "Projetos (obras)". Opções: (a) manter; (b) **"Projetos"** em ambos os menus, com "(obras)" só no subtítulo (recomendado, já que a tela passa a ser o cadastro completo); (c) nomes diferentes por menu.
4. **Status do projeto** (`LIG_ID_STATUS`, status com "Status de projeto" marcado). Entra como select no card Identificação, com os status de projeto. Opções: (a) **opcional** (recomendado; 1.042 projetos sem status); (b) obrigatório como no desktop (que não deixa criar projeto sem status cadastrado). Coluna e filtro avançado "Status".
5. **Fornecedor** (`FORNECEDOR_ID`, quase sem uso). Opções: (a) **entrar no card "Outras informações" com a busca compartilhada `helpers/buscas/fornecedor.js`** (recomendado, barato); (b) não trazer.
6. **Identificador** (`IDENTIFICADOR` int(2), 1 uso, finalidade não documentada). Opções: (a) **não trazer** e manter o valor gravado (recomendado); (b) trazer como número em "Outras informações". Pergunta: alguém usa?
7. **Planejamento: esforço (horas), custo (R$) e receita (%) estimado × real.** Opções: (a) **card recolhível "Planejamento" com os 6 campos digitáveis como no desktop, e ao lado o realizado calculado** (custo = contas a pagar do projeto; receita = contas a receber), sem gravar o calculado (recomendado); (b) só os campos digitáveis; (c) não trazer.
8. **Justificativa, Premissas e Restrições** (blobs RTF). Opções: (a) **três textos simples recolhíveis**: ao abrir, o RTF é convertido em texto; ao gravar, o texto vai como texto simples (o editor do desktop abre texto simples) — a formatação feita no desktop se perde só quando o campo é alterado na web, e a tela avisa (recomendado); (b) editor com formatação gravando RTF (mais trabalho, risco de incompatibilidade); (c) só leitura na web.
9. **Interessados** (`projeto_interessado`). Lista na tela (busca compartilhada de colaborador), com telefone e e-mail, adicionar/remover. Gravados junto com o projeto (mesma transação), sem repetir o colaborador, com auditoria (rótulo "Interessados", antes/depois como lista de nomes). Recomendado: entrar.
10. **Clientes vinculados** (`projeto_cliente`). Mesma forma dos interessados, com `helpers/buscas/cliente.js`. Recomendado: entrar (barato), num card recolhível.
11. **Cidades** (`projeto_cidades`, código IBGE). Lista com busca de cidade (UF + nome), sem repetir; o parâmetro `PROJETO_CIDADES_IGUAIS = N` passa a valer também na web (422 com o projeto que já tem a cidade) e o texto do catálogo deixa de dizer "só no desktop". Recomendado: entrar.
12. **Outras informações**: quantidade estimada de clientes, faturamento estimado, grupo de clientes (redes/grupos), grupo de produtos, data de aprovação/assinatura e simulador. Opções: (a) **card recolhível com todos, sendo o simulador só leitura** (a tela de Simulação não existe na web) (recomendado); (b) só data de aprovação e grupos; (c) nenhum.
13. **`OBS_GERAL`** (não aparece em nenhuma tela do desktop, 0 uso): fica fora.
14. **Exclusão.** O desktop apaga sem conferir (deixa contas, orçamentos e interessados órfãos — defeito, não copiar). Proposta: interessados, cidades e clientes vinculados são partes do projeto e **são excluídos junto** (transação, auditoria); continuam bloqueando (409, caminho inativar): contas a pagar/receber, lançamentos, rateios, comissões, alçadas, orçamentos/pedidos, compras, transações, atividades, repasses, fornecedores, produtos, grades, colaboradores e demais movimentos já listados em `USOS`.
15. **Prévia do registro** (obrigatória). Endpoint leve `GET /projeto/:id/resumo` com blocos: identificação (status, situação, cliente, responsável, prazos com atraso destacado, implantação); **financeiro** (a pagar / pago, a receber / recebido, saldo — como a aba Resumo do desktop, só das empresas liberadas; bloqueado sem 115.01 / 102.01); **vendas** (orçamentos/pedidos faturados e não faturados, total; bloqueado sem a consulta de orçamentos — código a confirmar); atividades (quantidade, em andamento, vencidas); interessados. Rodapé: Abrir cadastro, Editar, Mais ações.
16. **Mais ações** (o desktop não tem PopupMenu; a lista vem das abas da consulta e do Imprimir). Proposta, cada item com a permissão da tela de destino:
    - Contas a pagar do projeto (Pagamentos filtrado pelo projeto) — 115.01;
    - Contas a receber do projeto (Recebimentos filtrado) — 102.01;
    - Orçamentos / pedidos do projeto (Vendas filtrado) — permissão de consulta de orçamentos;
    - Atividades do projeto (lista filtrada) e Nova atividade — 1033.01 / 1033.02;
    - Relatório do projeto em PDF (decisão 18) — 1023.05.
    Pergunta: falta algum atalho usado no dia a dia (ex.: compras do projeto)?
17. **Listagem**: colunas e filtro avançado novos para tudo que entrar (status, fornecedor, planejamento, data de aprovação, grupos, quantidade de interessados/cidades, cidade/UF, interessado) nos catálogos `COLUNAS` e `CAMPOS` de `projeto_filtros.js`, com as mesmas permissões (valores financeiros com 115.01/102.01). Ajustes de padrão: `.tn-titulo` com subtítulo e "Remover" junto da grid.
18. **Relatórios.** O Imprimir do desktop (Relatório de projetos, `u_relprojetos`) e o especial "Projetos realizados". Opções: (a) **nesta tarefa, só o PDF da listagem (já existe); o "Relatório do projeto" (dados, interessados, atividades, previsto × realizado, financeiro) numa etapa seguinte** (recomendado); (b) fazer agora.
19. **Permissões.** Manter **1023** (sem código novo) e 1033. Nenhuma função nova é necessária se os blocos financeiros usarem 115.01/102.01. Se a tela entrar no menu do módulo 7, não muda nada no XML (o código continua no `FINANCEIRO-TREEVIEW.TRV`). Opção: também listar 1023/1033 no `PROJETOS-TREEVIEW.TRV` — **não recomendado** (o mesmo código em duas árvores pode duplicar o item ao regerar o catálogo; conferir antes se for desejado).
20. **Parâmetros.** Incluir `PRODUTOS_PARA_RESUMO_PROJETOS` no catálogo (assunto Projetos, nível sistema) — vale para o resumo da prévia (decisão 15) se a contagem de produtos entrar; senão, "só no desktop". Atualizar `PROJETO_CIDADES_IGUAIS` (decisão 11). Atualizar os posts das duas telas de parâmetros.
21. **Script de banco** `../api/scripts_banco/script_projetos_cadastro.sql` (reexecutável, `${DB_PREFIX}`, `USE` por seção, backup antes):
    - índices: `projeto(DESCRICAO(50))`, `projeto(LIG_ID_CLIENTE)`, `projeto(LIG_ID_RESPONSAVEL)`, `projeto_interessado(LIG_ID_PROJETO)`, `projeto_cidades(ID_PROJETO)`, `projeto_cliente(LIG_ID_PROJETO)`;
    - repetidos: remover os 4 pares repetidos de `projeto_interessado` e criar unicidade `(LIG_ID_PROJETO, LIG_ID_COLABORADOR)`; unicidade `(ID_PROJETO, CODIGO_IBGE)` em `projeto_cidades` e `(LIG_ID_PROJETO, LIG_ID_CLIENTE)` em `projeto_cliente`;
    - órfãos (regra da equipe: o vínculo vira NULL, nada é excluído): `projeto.LIG_ID_CLIENTE` (1; a coluna passa a aceitar NULL), `projeto_interessado.LIG_ID_PROJETO` (44; a coluna passa a aceitar NULL). Pergunta: nos interessados de projeto já excluído o NULL não tem utilidade — aceitar a exceção de **excluí-los**? Os órfãos de `ct_pagar`/`ct_receb`/`cad_orca.ID_PROJETO` (8/7/7) pertencem às telas financeiras e de vendas: propor no mesmo script (as colunas já aceitam NULL) ou deixar para a revisão dessas telas?
    - impacto no desktop: índices e unicidade não mudam o comportamento; o desktop deixa de conseguir gravar interessado repetido (hoje grava sem conferir — o erro de chave aparece na tela dele). Registrar no README e em `versao_script_sax`.
22. **Dados do demo**: ampliar `../api/demo/dados/` com projetos com status, interessados, cidades, clientes vinculados, planejamento, textos e um projeto em uso (para o 409) e outro só com interessados (para a exclusão permitida).
23. **Fora desta tarefa** (pendências do módulo, a decidir depois): Resumo dos projetos, Simulação, Cadastro de tipos de atividade (`projeto_cadatividade`), Repasse financeiro (408), Relatório financeiro (Faturamento × Projetos), Parâmetros do resumo, troca do modal antigo `general/projects/utils/datatable.js` em `financial/billings/entry_note.js` pela busca compartilhada.

## 5. Perguntas ao usuário

1. "Crie também o cadastro de projetos" quer dizer **completar a tela que já existe** (Financeiro > Projetos (obras)) e levá-la ao módulo Projetos, ou o cliente não achou a tela e basta o menu?
2. Qual cliente usa o gerenciamento de projetos (status, interessados, planejamento, cidades)? Medir nessa base antes de fechar as decisões 5 a 12.
3. Status obrigatório? (decisão 4)
4. Aceita perder a formatação (negrito, cores) da Justificativa/Premissas/Restrições quando o texto for alterado na web? (decisão 8)
5. Exceção para excluir os 44 interessados órfãos? Corrigir os órfãos de contas e orçamentos neste script? (decisão 21)
6. Atalhos a mais no "Mais ações"? (decisão 16)

## 6. Etapas propostas

1. **Banco e API**: script da decisão 21; API com os campos novos (POST/PUT), listas filhas gravadas com o projeto em transação, `GET /projeto/status` (status de projeto), exclusão com as partes do projeto, `GET /projeto/:id/resumo`, catálogos `COLUNAS`/`CAMPOS`, parâmetros no catálogo, auditoria das listas; testes jest (403, 422, 409, auditoria).
2. **Front**: formulário completo (cards essenciais + recolhíveis), listagem com prévia e Mais ações, menu do módulo 7, ajustes de padrão, celular 390 px, `tests/telas/rotas.js`.
3. **Demo, wiki e entrega**: dados do demo, revisão do post 5867 (e criação do post "Projetos" no módulo, se o nome mudar), artefato (`TFRM_ConsultaProjeto` → `financial/projects`), versão do script.
4. **Depois**: Relatório do projeto em PDF e as telas do item 23.
