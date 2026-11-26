# Cadastro de projetos completo — decisões aprovadas e etapa 1

Data: 21/11/2026. Levantamento e proposta em [levantamento.md](levantamento.md) (23 decisões).

## Respostas do usuário

1. **Completar a tela que já existe** (Financeiro > Cadastros > Projetos, rota `financial/projects`, permissões 1023 e 1033, post da wiki 5867) e levá-la ao menu do módulo Projetos (7).
2. A base de referência é a **engepad** (medida no levantamento).
3. **Status obrigatório**, como no desktop: só os status marcados como "Projetos"; sem nenhum cadastrado, a gravação responde 422 com mensagem clara.
4. Pode perder a formatação (RTF) da justificativa, das premissas e das restrições quando o texto for alterado na web (texto simples).
5. Banco: **nenhum registro é alterado ou apagado**; a API convive com os dados como estão (interessados repetidos e órfãos: ignorados e sem repetir na leitura). Ajuste posterior: pode haver script **só de estrutura** que não mude dados (índices); continuam proibidos limpar órfãos, remover repetidos, NULL em órfãos e chave única que exija apagar repetidos.
6. Mais ações: as que fizerem sentido da lista da decisão 16 (contas a pagar, contas a receber, orçamentos/pedidos do projeto já filtrados, atividades, nova atividade); o relatório do projeto fica para a etapa seguinte.

## Decisões (as recomendações do levantamento, com os ajustes acima)

| # | Decisão |
|---|---|
| 1 | Refazer e completar a tela existente (mesma rota, API `/projeto` e permissão 1023) |
| 2 | Menu do módulo 7: rotas `project/projects*` apontando para o mesmo controller (etapa 2) |
| 3 | Nome "Projetos" nos dois menus, "(obras)" só no subtítulo. A permissão continua "1023 - Projetos (obras)" (nome do item no catálogo e no XML do desktop) |
| 4 | Status **obrigatório** (resposta 3), só status de projeto |
| 5 | Fornecedor no card "Outras informações", busca compartilhada `helpers/buscas/fornecedor.js` |
| 6 | Identificador: não entra na tela; o valor gravado é mantido (está na leitura, na coluna e no filtro avançado) |
| 7 | Card "Planejamento": 6 campos digitáveis + realizado calculado (contas a pagar/receber), sem gravar o calculado |
| 8 | Justificativa, premissas e restrições em texto simples; o RTF é lido como texto e só é regravado quando muda (a tela avisa) |
| 9 | Interessados gravados com o projeto, sem repetir, com auditoria |
| 10 | Clientes vinculados, idem, com `helpers/buscas/cliente.js` |
| 11 | Cidades, sem repetir; `PROJETO_CIDADES_IGUAIS = N` vale também na web |
| 12 | Outras informações: todos os campos; simulador só leitura |
| 13 | `OBS_GERAL` fora |
| 14 | Exclusão: interessados, cidades e clientes vinculados saem junto; movimento continua bloqueando (409, tudo ou nada, caminho inativar) |
| 15 | Prévia com `GET /projeto/:id/resumo` |
| 16 | Mais ações: contas a pagar (115.01), contas a receber (102.01), orçamentos/pedidos (017.03/019.03), atividades (1033.01) e nova atividade (1033.02) |
| 17 | Catálogos `COLUNAS` e `CAMPOS` com tudo que entrou, valores financeiros com 115.01/102.01 |
| 18 | Relatório do projeto em PDF: **etapa seguinte** |
| 19 | Permissões: 1023 e 1033, sem código novo |
| 20 | `PRODUTOS_PARA_RESUMO_PROJETOS` no catálogo de parâmetros; texto de `PROJETO_CIDADES_IGUAIS` atualizado |
| 21 | Script de banco **só com índices** (resposta 5): `scripts_banco/script_projetos_cadastro.sql` |
| 22 | Dados do demo ampliados |
| 23 | Fora desta tarefa: Resumo dos projetos, Simulação, tipos de atividade, Repasse financeiro (408), Relatório financeiro, Parâmetros do resumo, troca do modal antigo em `financial/billings/entry_note.js` |

## Etapa 1 (API) — o que foi feito

### Banco
- `scripts_banco/script_projetos_cadastro.sql` (reexecutável, `${DB_PREFIX}`, `USE` por seção): só índices não únicos — `projeto(DESCRICAO(50))`, `(LIG_ID_CLIENTE)`, `(LIG_ID_RESPONSAVEL)`, `(LIG_ID_STATUS)`, `projeto_interessado(LIG_ID_PROJETO, LIG_ID_COLABORADOR)`, `projeto_cliente(LIG_ID_PROJETO, LIG_ID_CLIENTE)`, `projeto_cidades(ID_PROJETO, CODIGO_IBGE)` e `projeto_cidades(CODIGO_IBGE)`. Nenhum registro alterado; sem chave única (exigiria apagar os repetidos).
- Versão do desktop em `scripts_banco/versao_sax/script_projetos_cadastro.sql`, testada duas vezes em base descartável (8 comandos certos na 1ª rodada; 8 falhas ignoradas na 2ª). **Não gravada na `versao_script_sax`** (pendente de autorização e número reservado).
- Aplicado duas vezes na engepad local (backup `engepad_publico.bkp_projeto*_20261121`) e no demo. Registrado no `scripts_banco/README.md`.

### API (`controllers/geral/projeto.js`, `projeto_resumo.js`, `projeto_filtros.js`, `routes/geral/projeto.js`)
- Leitura e gravação em SQL próprio (o model continua só na listagem e nas outras telas): status, fornecedor, planejamento (esforço/custo/receita estimado e real), justificativa/premissas/restrições, quantidade de clientes e faturamento estimados, grupos de clientes e de produtos, data de aprovação, simulador (só leitura), identificador (só leitura, mantido).
- **Status obrigatório**: na inclusão sempre; na alteração quando o campo vem no corpo (sem o campo, fica o gravado — telas antigas). Só status com "Projetos" marcado, ativo; sem nenhum, 422 "Não há status de projeto cadastrado: cadastre um em Cadastros > Status marcando "Projetos"...". `GET /projeto/status` e `GET /projeto/regras` (com `status`, `tem_status`, `cidade_em_um_projeto`, `produtos_resumo`).
- Textos: blob em Windows-1252/CRLF; RTF lido como texto (`utils/rtf_texto.js`), `textos_formatados` diz quais tinham formatação; só regravado quando o texto muda.
- Listas `interessados`, `clientes_vinculados`, `cidades`: lidas sem repetir (o repetido gravado aparece uma vez, o órfão aparece com `existe: 'N'`); gravadas na transação do projeto incluindo só os novos e tirando os removidos (com as repetições deles); o que não muda fica como está. Códigos novos conferidos (inexistente/inativo → 422). `PROJETO_CIDADES_IGUAIS = N`: cidade nova já usada em outro projeto → 422 com o projeto.
- Alteração: campo ou lista que não vem no corpo fica como está.
- Auditoria com os rótulos da tela, listas como "código - nome".
- Exclusão: interessados, clientes vinculados e cidades apagados junto (transação); movimento continua no `USOS` (409 tudo ou nada).
- `GET /projeto/:id` devolve também `realizado` (contas a pagar/receber do projeto, como a aba Resumo do desktop: pago = com valor pago); `GET /projeto/:id/resumo` (1023.01) para a prévia: identificação, status, prazos (atraso), implantação, planejamento, financeiro (bloqueado sem 115.01/102.01), vendas (bloqueado sem 017.03 e 019.03; `PRODUTOS_PARA_RESUMO_PROJETOS` aplicado), atividades, interessados, clientes vinculados e cidades. Números só das empresas liberadas e com a visibilidade de cada tela; títulos agrupados contados uma vez.
- Catálogos: 55 campos e 47 colunas (status, identificador, fornecedor, interessado/cliente vinculado/cidade e quantidades, planejamento, textos, outras informações, pago/recebido/total a receber); valores financeiros com `permissao` 115.01/102.01 (antes os valores ficavam liberados para todos). Filtros prontos "Sem status" e "Sem interessados". Listagem aceita `status_id`.
- Vendas (`pedido_venda_filtros.js`): campo "Projeto" (lista com busca, `ID_PROJETO` ou `PROJETO_SERVICO_ID`) e coluna "Projeto", para o Mais ações abrir orçamentos/pedidos filtrados.
- Parâmetros: `PRODUTOS_PARA_RESUMO_PROJETOS` no catálogo (Projetos, sistema); `PROJETO_CIDADES_IGUAIS` vale também na web.

### Demo e testes
- `demo/dados/projetos.js` (registrado no `gerar_dados.js`; avulso `node demo/dados/projetos.js`): status de projeto, projeto completo em uso (409) e alterado, projeto sem movimento (excluível), projeto com justificativa RTF e interessado repetido. `previsao_carregamento.js` e `projeto_atividades.js` passam o status.
- `test/geral/projeto_cadastro.test.js` (22 testes).

## Pendências para a etapa 2 (front)
Formulário completo, listagem com prévia e Mais ações, menu do módulo 7, nome "Projetos", ajustes de padrão, celular, `tests/telas/rotas.js`, post da wiki 5867, artefato e versão do script (autorização).
