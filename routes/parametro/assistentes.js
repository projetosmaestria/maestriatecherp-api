const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const assistentes = require('../../controllers/parametro/assistentes');

/* Parâmetros e Configurações > Assistentes conectados e a autorização do assistente de IA (docs/mcp/decisoes.md) */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Assistentes de IA (Claude, ChatGPT) conectados ao SAX Web. Com a permissão 1073.01, só os do próprio usuário; com a 1073.03, os de todos (todos = true); sem nenhuma, 403. Aceita texto (colaborador ou assistente), situacao (ATIVA, CANCELADA ou VENCIDA), avancado (JSON), colunas=a,b, ordem, offset, limit e somente_total=1.' */
	assistentes.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Catálogo do filtro avançado de Assistentes conectados. Exige 1073.01 ou 1073.03.' */
	assistentes.filtros(req, res);
});
router.get('/meu_acesso', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'O acesso do próprio usuário nas consultas do assistente de IA: colaborador { codigo, nome, supervisor }, empresas liberadas [{ codigo, nome }] e consultas [{ consulta, tipo, permissao, liberada, como_liberar, restricoes [{ dado, motivo, permissao, como_liberar, nada_aparece }] }]. Só o do próprio usuário; não exige permissão.' */
	assistentes.meuAcesso(req, res);
});
router.get('/configuracao/:colaborador', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Configurar IA (Cadastros > Colaboradores > Mais ações): endereço para conectar (null com os assistentes desligados no servidor), assistentes [{ chave, nome, empresa, conectado }] e colaborador { codigo, nome, proprio } (proprio = quem abriu pode autorizar). O próprio usuário sempre consulta o dele; de outro colaborador exige a permissão 1073.03 (403). 404 quando o colaborador não existe.' */
	assistentes.configuracao(req, res);
});
router.get('/configuracao/:colaborador/teste', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Testa a conexão do assistente de IA do colaborador, sem gravar: servidor, empresa, colaborador, conexão, consulta de teste e última pergunta. Devolve itens [{ chave, titulo, situacao, texto }], com situacao OK, FALHA ou PENDENTE, e pronto (tudo OK). Mesmo acesso da configuração (403 e 404); 422 com assistente inválido. Com central=1 (empresa com servidor próprio) não confere o servidor: a tela usa POST /mcp/central/situacao da API central.'
	   #swagger.parameters['assistente'] = { in: 'query', required: true, type: 'string', description: 'CLAUDE ou CHATGPT' }
	   #swagger.parameters['central'] = { in: 'query', required: false, type: 'string', description: '1 na empresa com servidor próprio' } */
	assistentes.testar(req, res);
});
router.get('/:id/consultas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Consultas feitas por um assistente nos últimos 180 dias: data, ferramenta, filtros, resultado (SUCESSO, RECUSADA, ERRO) e quantidade de registros, sem o conteúdo da resposta. 404 quando a conexão é de outro colaborador e o usuário não tem a 1073.03. Aceita offset e limit (até 100).' */
	assistentes.consultas(req, res);
});
router.post('/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Cancela as conexões (até 200): o assistente para na consulta seguinte. As próprias com a 1073.01, as de todos com a 1073.03; se alguma não existir ou for de outro colaborador, 404 e nenhuma é cancelada. Devolve canceladas (as que estavam ativas).'
	   #swagger.parameters['body'] = { in: 'body', schema: { ids: [1] } } */
	assistentes.cancelar(req, res);
});
router.post('/pedido', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Tela de autorização: confere o pedido do assistente (parâmetros OAuth recebidos na URL) sem gravar. Devolve assistente { nome, empresa } e impedimento (motivo para o usuário não poder autorizar, ou null), ou recusa (endereço para devolver o erro ao assistente). 422 quando o programa não é aceito; 409 quando os assistentes estão desligados no servidor. Com central = true (empresa com servidor próprio), a API central já conferiu o pedido e esta não precisa estar ligada.'
	   #swagger.parameters['body'] = { in: 'body', schema: { pedido: { client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', redirect_uri: 'https://claude.ai/api/mcp/auth_callback', response_type: 'code', code_challenge: 'desafio S256', code_challenge_method: 'S256', state: 'abc' } } } */
	assistentes.pedido(req, res);
});
router.post('/autorizacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Resposta do usuário na tela de autorização. autorizar = S grava a conexão e devolve em retorno o endereço do assistente com o código (2 minutos, um uso); N devolve o endereço com access_denied. 403 sem a permissão 1073.01, com o parâmetro "Permitir assistentes de IA" desligado, no Acesso restrito, no "Acessar como" e no acesso de contador. Com central = true e cnpj (empresa com servidor próprio), devolve só codigo, e o retorno é montado por POST /mcp/central/retorno da API central.'
	   #swagger.parameters['body'] = { in: 'body', schema: { pedido: { client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', redirect_uri: 'https://claude.ai/api/mcp/auth_callback', response_type: 'code', code_challenge: 'desafio S256', code_challenge_method: 'S256', state: 'abc' }, autorizar: 'S' } } */
	assistentes.autorizacao(req, res);
});

module.exports = router;
