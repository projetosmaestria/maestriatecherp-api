var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var projeto = require("../../controllers/geral/projeto");

/* GET projetos */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os projetos (obras) — Financeiro > Cadastros > Projetos (obras) e modais de busca de outras telas.<br><br>
            Cada registro traz também <code>nome_cliente</code>, <code>nome_responsavel</code>, <code>nome_centro_custo</code> e <code>qtd_lancamentos</code> (contas a pagar e a receber das empresas liberadas para o usuário).<br><br>
            <b>Exemplo</b> — projetos ativos: <code>GET /projeto?ativo=S</code>` */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros. Padrão: 100. Use -1 para trazer todos.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{"campo","ordem"}]. Campos: id_projeto, descricao, ativo, data_cadastro, data_inicio_estimado, data_fim_estimado, data_inicio_real, data_fim_real, rece_estimado, nome_cliente, nome_responsavel, nome_centro_custo, qtd_lancamentos ou uma das colunas pedidas em <code>colunas</code>. Padrão: id_projeto desc.', example: '[{"campo":"descricao","ordem":"asc"}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca por descrição ou código. Termine com vírgula, ponto ou asterisco para código exato (ex.: 12,).', example: 'Reforma' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ou N.', example: 'S' } */
        /* #swagger.parameters['cliente_id'] = { in: 'query', type: 'integer', description: 'Só os projetos deste cliente.' } */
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
        /* #swagger.description = `Regras do cadastro de projetos vindas dos parâmetros do sistema: <code>exigir_responsavel</code> (OBRIGATORIO_RESPONSAVEL_PROJETO).` */
	projeto.regras(req, res);
});

/* GET projeto */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna o projeto com os nomes dos vínculos, a observação (aba "Descrição" do desktop) e <code>usos</code> (onde é usado). Projeto inexistente devolve null.` */
	projeto.read(req, res);
});

/* POST projeto */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um projeto (obra).<br><br>
            <b>Corpo:</b> descricao (até 100, gravada como digitada), ativo (S/N), cliente_id, centro_custo_id, responsavel_id (opcionais), data_inicio_estimado, data_fim_estimado, data_inicio_real, data_fim_real (AAAA-MM-DD, opcionais), observacao.<br><br>
            Exige a permissão 1023.02 (403). Descrição vazia ou repetida, código de cliente/centro de custo/responsável inexistente ou inativo, data inválida ou fim antes do início respondem 422 com a lista. Registrado no log de auditoria.` */
	projeto.create(req, res);
});

/* PUT projeto */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera um projeto (mesmo corpo do POST). Os demais campos do desktop (custos, esforço, status, cidades, interessados...) ficam como estão.<br><br>Exige a permissão 1023.03 (403); 422 com a lista dos problemas. Registrado no log de auditoria.` */
	projeto.update(req, res);
});

/* DELETE projeto */
router.delete('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais projetos (códigos separados por vírgula).<br><br>Exige a permissão 1023.04 (403). Tudo ou nada: projeto usado em contas a pagar/receber, rateios, orçamentos, alçadas, atividades ou outros cadastros responde 409 com os vínculos — o caminho é inativar.` */
	projeto.delete(req, res);
});

module.exports = router;
