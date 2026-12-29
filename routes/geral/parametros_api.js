var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var parametros = require('../../controllers/geral/parametros_api');

/* Parâmetros > Parâmetros da API (470 - API SAX) — uFrmConsultaParametroAPISAX.pas e uFrmParametrosAPISAX.pas do desktop. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Catálogo da tela: <b>recursos</b> (grupos com prefixo e rótulo), <b>metodos</b>, <b>situacoes</b> de pedido, <b>identificacoes</b> de produto, opções da fila (<b>pedido_fila</b>, <b>produto_fila</b>), <b>listas</b>, <b>limites</b> e <b>empresas</b>. Exige 470.01.' */
	parametros.opcoes(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Campos do filtro avançado da listagem (tipo, usuário de integração, validade, último uso...) e filtros prontos. Exige 470.01.' */
	parametros.filtros(req, res);
});

router.get('/colaboradores_integracao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Usuários de integração (colaboradores com INTEGRACAO = S): <code>{ data: [{ codigo, nome, ativo, bloqueado, supervisor, tokens }] }</code>. Exige 470.01.' */
	parametros.colaboradores(req, res);
});

router.post('/colaborador_integracao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Cria um usuário de integração <code>{ nome }</code>: colaborador ativo, sem acesso ao sistema (não faz login), sem permissões nem filiais. Exige 470.02 e 003.02.' */
	parametros.novoColaborador(req, res);
});

router.get('/faturamento/:empresa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Opções do faturamento de pedido de compra da empresa: <b>compra</b> (transações de entrada tipo C) e <b>venda</b> (saída tipo V), ativas, cada uma com { codigo, nome, plano, setor, series }, e os <b>setores</b> da empresa. Exige 470.01.' */
	parametros.faturamento(req, res);
});

router.get('/token', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Gera um token novo (25 letras/números + &quot;.&quot; + 25), sem gravar. Exige 470.01.' */
	parametros.token(req, res);
});

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Parâmetros da API. Responde <code>{ total, data: [{ id, descricao, tipo, token (mascarado), colaborador_id, colaborador_nome, validade, ultimo_uso, ultima_forma, ... }] }</code>. Aceita <b>tipo</b>, <b>avancado</b> (filtro avançado), <b>colunas</b>, <b>ordem</b>, <b>somente_total=1</b> e <b>limit=-1</b> (exportação). Exige 470.01.' */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código, parte da descrição ou do usuário, ou o token completo.' } */
	/* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ou N (vazio: todos).' } */
	/* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
	/* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 100.' } */
	parametros.index(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Um parâmetro: dados, <b>tipo</b>, <b>mascarado</b> (o completo só por POST /:id/token, quando <b>pode_mostrar</b> e <b>pode_ver</b>), <b>colaborador</b> (integração), segurança (validade, limite, IPs, token direto), último uso, <b>possui_senha</b> (a senha não é devolvida), <b>listas</b> e <b>itens</b> da fila e <b>faturamento</b>. Exige 470.01.' */
	parametros.ver(req, res);
});

router.post('/:id/token', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'O token completo: <code>{ token }</code>. Só supervisor ou acesso restrito, na própria conta (403 para os demais), com a senha do login no corpo <code>{ senha }</code> (422 senha errada, 429 depois de 5 erradas em 15 minutos). A visualização fica no histórico e avisa os supervisores no sino. 409 quando só a assinatura do token está guardada: gere um novo.' */
	parametros.verToken(req, res);
});

router.post('/:id/novo_token', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Gera um token novo e devolve <code>{ token, anterior_ate }</code> (depois, o token só aparece para supervisor ou acesso restrito, em POST /:id/token, se <b>ver_depois</b>). Integração: o anterior vale por mais 7 dias. Aplicação: o anterior deixa de valer na hora. Exige 470.05.' */
	parametros.novoToken(req, res);
});

router.post('/:id/converter', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Converte um token de aplicação em token de integração. Corpo <code>{ colaborador_id }</code> (usuário de integração existente) ou <code>{ nome }</code> (cria um, com as permissões equivalentes às colunas recurso×método do token e as filiais da lista de empresas, limitadas às de quem converte). O token continua valendo direto por 90 dias. Exige 470.03 e 470.05 (e 003.02 para criar o usuário).' */
	parametros.converter(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Inclui um parâmetro. <b>tipo</b>: APLICACAO (token digitado ou gerado) ou INTEGRACAO (com <b>colaborador_id</b>; o token é gerado, guardado cifrado e devolvido nesta resposta em <b>token</b>). Corpo: ver PUT. Exige 470.02.' */
	parametros.novo(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Altera o parâmetro. Corpo: <code>{ descricao, ativo: &quot;S&quot;|&quot;N&quot;, colaborador_id (integração), validade, direto_ate, limite_minuto, ips_permitidos, usuario, senha (vazia mantém a atual), limpar_senha, fila_ativa, pedido_fila, produto_fila, atualizar_cliente, identificacao, situacoes_compra: [&quot;AI&quot;], situacoes_venda, listas: { setores_fila, tabelas_preco }, faturamento: [{ empresa, transacao, serie, plano, setor, faturar_venda, transacao_venda, serie_venda, plano_venda, setor_venda }] }</code>. O token muda só por /:id/novo_token. As listas da fila e o faturamento são regravados. 422 com <b>erros</b> quando há dados inválidos, 409 com token repetido. Exige 470.03.' */
	parametros.alterar(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Exclui o parâmetro e as listas dele. O parâmetro 1 (fila de integração) não é excluído (409). Exige 470.04.' */
	parametros.excluir(req, res);
});

module.exports = router;
