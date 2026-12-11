var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var atividade = require("../../controllers/geral/projeto_atividade");

/* GET atividades */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as atividades dos projetos — Financeiro > Cadastros > Atividades do projeto e modais de busca de atividade de outras telas (livre, sem permissão própria).<br><br>
            Cada registro traz os campos da atividade e também <code>nome_projeto</code>, <code>projeto_ativo</code>, <code>nome_tipo</code>, <code>andamento</code> (N não iniciada, A em andamento, C concluída) e <code>qtd_lancamentos</code> (contas a pagar e a receber das empresas liberadas para o usuário).<br><br>
            <b>Exemplo</b> — atividades do projeto 3: <code>GET /projeto_atividade?id_projeto=3</code>` */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros. Padrão: 100. Use -1 para trazer todos.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;,&quot;ordem&quot;}]. Campos: id_atividade, descricao, nome_projeto, nome_tipo, data_cadastro, datas, esforço, custos, receitas, percentual_honorario_devedor, qtd_lancamentos, andamento ou uma das colunas pedidas em <code>colunas</code>. Padrão: id_atividade desc.', example: '[{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca por palavras na descrição da atividade, na do projeto ou no código. Termine com vírgula, ponto ou asterisco para código exato (ex.: 12,).', example: 'Fundação' } */
        /* #swagger.parameters['id_projeto'] = { in: 'query', type: 'integer', description: 'Só as atividades deste projeto (também aceita projeto_id).' } */
        /* #swagger.parameters['andamento'] = { in: 'query', type: 'string', description: 'N (não iniciada), A (em andamento) ou C (concluída), pelas datas reais.' } */
        /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON; catálogo em GET /projeto_atividade/filtros). 422 se inválido.' } */
        /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 devolve só { total }.' } */
        /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid (catálogo em grid_preferencia/projeto_atividades), devolvidas como col_<chave>.' } */
	atividade.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado da listagem de atividades do projeto: <code>campos</code> (com as opções do andamento) e <code>atalhos</code>. O código no ProJuris só aparece com a integração ligada.` */
	atividade.filtros(req, res);
});

/* GET tipos de atividade */
router.get('/tipos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Tipos de atividade (cadastro de atividades do módulo de projetos do desktop), para a busca do campo "Tipo de atividade": <code>{ total, data: [{ codigo, descricao }] }</code>. Filtros: texto, offset, limit (até 200).` */
	atividade.tipos(req, res);
});

/* GET atividade */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna a atividade com os nomes do projeto e do tipo, a observação em texto (a do desktop é RTF), o código no ProJuris e <code>usos</code> (onde é usada). Atividade inexistente devolve null.` */
	atividade.read(req, res);
});

/* POST atividade */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria uma atividade do projeto.<br><br>
            <b>Corpo:</b> descricao (até 100, gravada como digitada), projeto_id (obrigatório, ativo), tipo_id (opcional), data_inicio_estimado, data_fim_estimado, data_inicio_real, data_fim_real (AAAA-MM-DD), esforco_estimado, esforco_real (hh:mm), custo_estimado, custo_real, recebimento_estimado, recebimento_real, percentual_honorario_devedor (0 a 999,99), observacao, projuris_id (opcional).<br><br>
            Exige a permissão 1033.02 (403). Descrição vazia ou repetida no mesmo projeto, projeto inexistente ou inativo, data inválida ou fim antes do início, esforço ou valor inválido e código do ProJuris já ligado a outra atividade respondem 422 com a lista. Registrado no log de auditoria.` */
	atividade.create(req, res);
});

/* PUT atividade */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera uma atividade (mesmo corpo do POST). A observação só é regravada quando muda; quantidade e débito/crédito (sem tela no desktop) ficam como estão.<br><br>Exige a permissão 1033.03 (403); 422 com a lista dos problemas. Registrado no log de auditoria.` */
	atividade.update(req, res);
});

/* DELETE atividade */
router.delete('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove uma ou mais atividades (códigos separados por vírgula).<br><br>Exige a permissão 1033.04 (403). Tudo ou nada: atividade usada em contas a pagar/receber, rateios, pedidos, compras, fornecedores, produtos, grades ou outros cadastros responde 409 com os vínculos.` */
	atividade.delete(req, res);
});

module.exports = router;
