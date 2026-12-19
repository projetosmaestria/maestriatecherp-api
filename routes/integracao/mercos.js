const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const mercos = require('../../controllers/integracao/mercos');
const conf = require('../../controllers/integracao/mercos_configuracao');

/* Venda e Faturamento > Integração Mercos (permissão 433.11 - Sincronizar Dados Mercos). */

router.get('/produtos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Sem consultar=S: as empresas com a Integração Mercos ativa (liberadas ao usuário). Com consultar=S: os produtos da Mercos (todas as páginas)
	   de cada empresa (ou da empresa pedida), com saldo e preço de tabela, ligados ao SAX pelo código Mercos da empresa (produto_mercos_ids), em cadastrados e
	   não cadastrados; com produto (código do SAX), só os códigos Mercos desse produto. Só leitura. Exige 433.11.' */
	mercos.produtos(req, res);
});

// Parâmetros da integração por empresa (tela do desktop TFrmParametroMercos). 1014 - Parâmetros das integrações (ou 315).
router.get('/empresas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Empresas liberadas ao usuário com a situação da Integração Mercos: { data: [{ codigo, nome, configurada, ativa, processado_por (WEB|DESKTOP) }] }. 1014.01 ou 315.01.' */
	conf.empresas(req, res);
});
router.get('/empresa/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Parâmetros da Integração Mercos da empresa (integracao_mercos e as listas mercos_setor_estoque, mercos_tabela_preco e mercos_tipo_pedido). Os tokens nunca voltam: só possui_application_token/possui_company_token e tokens_do_desktop. Traz componentes_disponiveis (fórmula do estoque customizado) e ambiente { cifra_configurada, importacao_web_disponivel }. Empresa sem linha volta com configurado = false e os padrões do desktop. 404 empresa não liberada. 1014.01 ou 315.01.' */
	conf.obter(req, res);
});
router.put('/empresa/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Grava os parâmetros da empresa (cria a linha se faltar). Token vazio mantém o atual; os da web são gravados cifrados em CREDENCIAIS_WEB (as colunas do desktop não são alteradas). Listas setores_estoque [{ setor }], tabelas_preco [{ tabela, padrao S/N }] (uma padrão) e tipos_pedido_status [{ tipo, status }] trocadas inteiras quando enviadas. 422 com a lista dos problemas (códigos inexistentes, tokens faltando para ligar, "Quem processa" = SAX Web antes de a importação pela web estar disponível). 409 sem a chave de criptografia no servidor. Grava o log de alteração. 1014.03 ou 315.03.' */
	conf.salvar(req, res);
});
router.post('/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Testa o acesso à Mercos com o gravado e o digitado ({ empresa_id, url?, application_token?, company_token? }), só com consultas: GET /formas_pagamento, /condicoes_pagamento e /segmentos. { ok, motivo?, formas_pagamento, condicoes_pagamento, segmentos, avisos }. 1014.06 ou 315.03.' */
	conf.testar(req, res);
});
router.get('/segmentos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Segmentos de clientes da Mercos da empresa (?empresa=), para o vínculo do cliente: { data: [{ id, nome }] }. Só consulta. 409 sem os tokens; 502 quando a Mercos não responde. 1014.01, 315.01 ou 433.11.' */
	conf.segmentos(req, res);
});

// Vínculo dos cadastros com a Mercos por empresa (Mais ações > Mercos). tipo: cliente, fornecedor, forma_pagamento,
// tipo_recebimento, status, tipo_pedido ou produto.
router.get('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Vínculo do registro com a Mercos em cada empresa com a integração e liberada ao usuário: { tipo, id, descricao, ativo, integrar_por_empresa, segmento, unidades (produto: [{ unidade_id, sigla, descricao, padrao_saida }]), conflitos: [{ empresa, codigo, registro, descricao }] (código também usado por outro registro), pode_alterar, empresas: [{ empresa_id, empresa_nome, integracao_ativa, processado_por, integrar (S/N), segmento, codigos: [{ codigo, unidade_id }] }] }. 404 tipo ou registro inexistente. 1014.01, 315.01 ou 433.11.' */
	conf.vinculos(req, res);
});
router.put('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Grava o vínculo nas empresas enviadas (as demais ficam como estão), numa transação: { empresas: [{ empresa_id, integrar (S/N; não vale para produto), segmento (cliente), codigos: [{ codigo (só números), unidade_id (produto: uma unidade do produto, um código por unidade) }] }] }. 422 com a lista dos problemas e, para código NOVO já usado por outro registro do mesmo tipo na mesma empresa, usados: [{ empresa, codigo, registro, descricao }]. 409 sem empresa com a integração. Grava o log de alteração no cadastro. 1014.03, 315.03 ou 433.11.' */
	conf.salvarVinculos(req, res);
});

module.exports = router;
