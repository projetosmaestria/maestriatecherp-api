var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var projeto = require("../../controllers/geral/projeto");

/* GET projetos */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os projetos — Financeiro > Cadastros > Projetos e modais de busca de outras telas.<br><br>
            Cada registro traz também <code>nome_cliente</code>, <code>nome_responsavel</code>, <code>nome_centro_custo</code>, <code>nome_status</code> e <code>qtd_lancamentos</code> (contas a pagar e a receber das empresas liberadas para o usuário).<br><br>
            <b>Exemplo</b> — projetos ativos: <code>GET /projeto?ativo=S</code>` */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros. Padrão: 100. Use -1 para trazer todos.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{"campo","ordem"}]. Campos: id_projeto, descricao, ativo, data_cadastro, data_inicio_estimado, data_fim_estimado, data_inicio_real, data_fim_real, rece_estimado, nome_cliente, nome_responsavel, nome_centro_custo, qtd_lancamentos ou uma das colunas pedidas em <code>colunas</code>. Padrão: id_projeto desc.', example: '[{"campo":"descricao","ordem":"asc"}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca por descrição ou código. Termine com vírgula, ponto ou asterisco para código exato (ex.: 12,).', example: 'Reforma' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ou N.', example: 'S' } */
        /* #swagger.parameters['cliente_id'] = { in: 'query', type: 'integer', description: 'Só os projetos deste cliente.' } */
        /* #swagger.parameters['status_id'] = { in: 'query', type: 'integer', description: 'Só os projetos deste status.' } */
        /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON; catálogo em GET /projeto/filtros). 422 se inválido.' } */
        /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 devolve só { total }.' } */
        /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid (catálogo em grid_preferencia/projetos), devolvidas como col_<chave>.' } */
	projeto.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado da listagem de projetos (obras): <code>campos</code> e <code>atalhos</code>.` */
	projeto.filtros(req, res);
});

/* GET regras do cadastro (parâmetros do desktop) */
router.get('/regras', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Regras do cadastro de projetos vindas dos parâmetros do sistema: <code>exigir_responsavel</code> (OBRIGATORIO_RESPONSAVEL_PROJETO), <code>cidade_em_um_projeto</code> (PROJETO_CIDADES_IGUAIS = N), <code>produtos_resumo</code> (PRODUTOS_PARA_RESUMO_PROJETOS) e os status de projeto (<code>status</code>, <code>tem_status</code>).` */
	projeto.regras(req, res);
});

/* GET status de projeto */
router.get('/status', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Status de projeto: cad_status com "Projetos" marcado (como o combo do desktop), ativos primeiro: <code>{ total, data: [{ codigo, descricao, cor, ativo }] }</code>.` */
	projeto.status(req, res);
});

/* GET resumo do projeto (prévia da listagem) */
router.get('/:id/resumo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Dados do painel de prévia da listagem de projetos: identificação, status, prazos (atraso), implantação, planejamento, <code>financeiro</code> (contas a pagar e a receber das empresas liberadas; bloco <code>bloqueado</code> sem 115.01 / 102.01), <code>vendas</code> (orçamentos/pedidos; bloqueado sem 017.03 e 019.03), <code>atividades</code>, interessados, clientes vinculados e cidades.<br><br>Exige 1023.01 (403); 404 se o projeto não existe.` */
	projeto.resumo(req, res);
});

/* GET projeto */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna o projeto com os nomes dos vínculos, os textos (observação, justificativa, premissas, restrições; o RTF do desktop vem como texto e <code>textos_formatados</code> diz quais tinham formatação), as listas <code>interessados</code>, <code>clientes_vinculados</code> e <code>cidades</code> (sem repetir), <code>usos</code> (onde é usado) e <code>realizado</code> (contas a pagar/receber do projeto; bloco bloqueado sem 115.01/102.01). Projeto inexistente devolve null.` */
	projeto.read(req, res);
});

/* POST projeto */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um projeto (obra).<br><br>
            <b>Corpo:</b> descricao (até 100, gravada como digitada), status_id (obrigatório: status de projeto ativo), ativo (S/N), cliente_id, centro_custo_id, responsavel_id, fornecedor_id, grupo_cliente_id, grupo_produto_id, datas (AAAA-MM-DD: data_inicio_estimado, data_fim_estimado, data_inicio_real, data_fim_real, data_visita_tecnica, data_survey, data_projeto, data_aprovacao), esforco_estimado, esforco_real, custo_estimado, custo_real, receita_estimada, receita_real, qtde_clientes_estimado, faturamento_estimado, observacao, justificativa, premissas, restricoes (texto simples), interessados (códigos de colaborador), clientes_vinculados (códigos de cliente), cidades (códigos IBGE), projuris_id.<br><br>
            Exige a permissão 1023.02 (403). Descrição vazia ou repetida, status faltando (ou nenhum status de projeto cadastrado) ou que não é de projeto, código inexistente ou inativo, data ou valor inválido, fim antes do início e cidade já usada em outro projeto (PROJETO_CIDADES_IGUAIS = N) respondem 422 com a lista. Projeto e listas gravados numa transação, sem repetir. Registrado no log de auditoria.` */
	projeto.create(req, res);
});

/* PUT projeto */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera um projeto (mesmo corpo do POST). Campo ou lista que não vem no corpo fica como está (inclusive o status e o identificador); a lista enviada substitui a gravada (inclui os novos, tira os removidos).<br><br>Exige a permissão 1023.03 (403); 422 com a lista dos problemas. Registrado no log de auditoria.` */
	projeto.update(req, res);
});

/* DELETE projeto */
router.delete('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais projetos (códigos separados por vírgula).<br><br>Exige a permissão 1023.04 (403). Tudo ou nada: projeto usado em contas a pagar/receber, rateios, orçamentos, alçadas, atividades ou outros cadastros responde 409 com os vínculos — o caminho é inativar. Interessados, clientes vinculados e cidades são excluídos junto.` */
	projeto.delete(req, res);
});

module.exports = router;
