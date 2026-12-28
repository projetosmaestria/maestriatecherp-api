const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const gv = require('../../controllers/vendas/gestao_vendas');

/*
 * Venda e Faturamento > Gestão de Vendas: Catálogos (479), Frotas (481), Catálogos - Lotes (480), Configuração de Email
 * (484), Enviar Email Personalizado (477.03), Relatório Contatos Efetuados (482.05) e Dashboard (483.01). Detalhes de cada rota em controllers/vendas/gestao_vendas.js.
 */

// Catálogos e Frotas (cadastros simples: descrição e ativo)
for (const [caminho, c] of [['catalogos', gv.catalogos], ['frotas', gv.frotas]]) {
	router.get(`/${caminho}`, verificarjwt, (req, res) => c.index(req, res)); // texto, ativo (S/N), ordem, offset, limit (-1 = exportação)
	router.get(`/${caminho}/:id`, verificarjwt, (req, res) => c.detalhe(req, res));
	router.post(`/${caminho}`, verificarjwt, (req, res) => c.novo(req, res)); // { descricao, ativo }
	router.put(`/${caminho}/:id`, verificarjwt, (req, res) => c.alterar(req, res));
	router.delete(`/${caminho}/:id`, verificarjwt, (req, res) => c.excluir(req, res)); // recusa o que está em uso
}

// Catálogos - Lotes
router.get('/lotes/opcoes', verificarjwt, (req, res) => gv.lotes.opcoes(req, res));
router.get('/lotes/individuais', verificarjwt, (req, res) => gv.lotes.individuais(req, res));
router.get('/lotes/contatos', verificarjwt, (req, res) => gv.lotes.contatos(req, res)); // cliente ou vendedor
router.get('/lotes', verificarjwt, (req, res) => gv.lotes.index(req, res)); // texto, catalogo, situacao (enviado|nao_enviado), de, ate, usuario
router.get('/lotes/:id', verificarjwt, (req, res) => gv.lotes.detalhe(req, res));
router.post('/lotes', verificarjwt, (req, res) => gv.lotes.novo(req, res)); // { catalogo, vendedor, itens: [{ cliente, contato }] }
router.put('/lotes/:id', verificarjwt, (req, res) => gv.lotes.alterar(req, res));
router.delete('/lotes/:id', verificarjwt, (req, res) => gv.lotes.excluir(req, res));
router.post('/lotes/:id/etiquetas', verificarjwt, (req, res) => gv.lotes.etiquetas(req, res)); // { gabarito, endereco, copias, posicao_inicial, marcar_envio } → { pdf (base64), etiquetas, paginas, marcados, avisos }

// Configuração Modelo Email
router.get('/modelos/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Configuração de Email']
	   #swagger.description = 'Empresas liberadas, tags, destinatários, formatos e permissões da tela Configuração de Email. Exige 484.01.' */
	gv.modelos.opcoes(req, res);
});
router.get('/modelos/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Configuração de Email']
	   #swagger.description = 'Catálogo do filtro avançado dos modelos de e-mail. Exige 484.01.' */
	gv.modelos.filtros(req, res);
});
router.post('/modelos/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Configuração de Email']
	   #swagger.description = 'Texto do modelo com as tags trocadas por dados de exemplo e as tags que não têm valor no envio. Exige 484.01.'
	   #swagger.parameters['body'] = { in: 'body', schema: { configuracao: 'Olá, »C1[000]' } } */
	gv.modelos.previa(req, res);
});
router.get('/modelos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Configuração de Email']
	   #swagger.description = 'Modelos de e-mail das empresas liberadas. Exige 484.01. Aceita texto (descrição ou código), destinatario (C = clientes, F = fornecedores), empresa, avancado (JSON; 422 se inválido), colunas=a,b, ordem, offset, limit (-1 = todos) e somente_total=1.' */
	gv.modelos.index(req, res);
});
router.get('/modelos/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Configuração de Email']
	   #swagger.description = 'Modelo de e-mail com o texto e as tags sem valor no envio. Exige 484.01; 404 se for de empresa não liberada.' */
	gv.modelos.detalhe(req, res);
});
router.post('/modelos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Configuração de Email']
	   #swagger.description = 'Inclui um modelo de e-mail. destinatario: C ou F; formato: M (texto) ou H (HTML). Exige 484.02; 422 com os problemas.'
	   #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Boas-vindas', empresa: 1, destinatario: 'C', formato: 'M', configuracao: 'Olá, »C1[000]' } } */
	gv.modelos.novo(req, res);
});
router.put('/modelos/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Configuração de Email']
	   #swagger.description = 'Altera o modelo de e-mail. Exige 484.03.'
	   #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Boas-vindas', empresa: 1, destinatario: 'C', formato: 'M', configuracao: 'Olá, »C1[000]' } } */
	gv.modelos.alterar(req, res);
});
router.delete('/modelos/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Configuração de Email']
	   #swagger.description = 'Exclui um ou vários modelos (códigos separados por vírgula), tudo ou nada. Exige 484.04; 409 quando algum dos códigos não existe ou é de empresa não liberada: nenhum é excluído.' */
	gv.modelos.excluir(req, res);
});

// Enviar Email Personalizado
router.get('/email/opcoes', verificarjwt, (req, res) => gv.email.opcoes(req, res));
router.get('/email/cliente/:id', verificarjwt, (req, res) => gv.email.cliente(req, res));
router.post('/email/montar', verificarjwt, (req, res) => gv.email.montar(req, res)); // { modelo, empresa, cliente }
router.post('/email/enviar', verificarjwt, (req, res) => gv.email.enviar(req, res)); // { empresa, cliente, modelo, para, assunto, mensagem, formato, anexos: [{ nome, tipo, conteudo (base64) }] }

// Relatório Contatos Efetuados
// Dashboard (TFRM_DashboardGestaoVendas): vendedor, empresa, mes (AAAA-MM), frota; carteira: classe (A|I|N), texto, avancado, ordem, offset, limit, somente_total
router.get('/dashboard/opcoes', verificarjwt, (req, res) => gv.dashboard.opcoes(req, res));
router.get('/dashboard/resumo', verificarjwt, (req, res) => gv.dashboard.resumo(req, res));
router.get('/dashboard/carteira', verificarjwt, (req, res) => gv.dashboard.carteira(req, res));
router.get('/dashboard/cliente/:id', verificarjwt, (req, res) => gv.dashboard.cliente(req, res));
// Ações do dashboard (etapa 2)
const ga = gv.dashboardAcoes;
router.get('/dashboard/alteracao_automatica', verificarjwt, (req, res) => ga.alteracaoAutomatica(req, res)); // vendedor
router.get('/dashboard/cliente/:id/contatos', verificarjwt, (req, res) => ga.contatos(req, res));
router.post('/dashboard/cliente/:id/contatos', verificarjwt, (req, res) => ga.incluirContato(req, res)); // { canal, mensagem, efetivado }
router.delete('/dashboard/cliente/:id/contatos/:contato', verificarjwt, (req, res) => ga.excluirContato(req, res));
router.get('/dashboard/cliente/:id/observacoes', verificarjwt, (req, res) => {
	/* #swagger.description = 'Observações do cliente, da mais recente para a mais antiga, 50 por vez (permissão 001.10). O cliente precisa estar na carteira de um vendedor que o usuário vê (404 se não). <b>proximo</b> é o offset da página seguinte (null no fim).'
	   #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Primeiro registro da página (padrão 0)' } */
	ga.observacoes(req, res);
});
router.post('/dashboard/cliente/:id/observacoes', verificarjwt, (req, res) => {
	/* #swagger.description = 'Grava uma observação do cliente com o usuário logado (permissão 001.19). 422 sem texto ou com mais de 5.000 caracteres.'
	   #swagger.parameters['body'] = { in: 'body', schema: { observacao: 'Prefere receber a visita à tarde' } } */
	ga.incluirObservacao(req, res);
});
router.delete('/dashboard/cliente/:id/observacoes/:observacao', verificarjwt, (req, res) => {
	/* #swagger.description = 'Exclui uma observação do cliente (permissão 001.20). 404 se a observação for de outro cliente.' */
	ga.excluirObservacao(req, res);
});
router.get('/dashboard/cliente/:id/retorno', verificarjwt, (req, res) => ga.retorno(req, res));
router.post('/dashboard/cliente/:id/retorno', verificarjwt, (req, res) => ga.agendarRetorno(req, res)); // { data, hora, responsavel, observacao }
router.put('/dashboard/cliente/:id/retorno', verificarjwt, (req, res) => ga.reagendarRetorno(req, res));
router.post('/dashboard/cliente/:id/retorno/concluir', verificarjwt, (req, res) => ga.concluirRetorno(req, res));
router.get('/dashboard/cliente/:id/telefone_email', verificarjwt, (req, res) => ga.telefoneEmail(req, res));
router.put('/dashboard/cliente/:id/telefone_email', verificarjwt, (req, res) => ga.gravarTelefoneEmail(req, res)); // { celular, emails: [], emails_cobranca: [] }

router.get('/contatos_efetuados/opcoes', verificarjwt, (req, res) => gv.contatos.opcoes(req, res));
router.get('/contatos_efetuados/relatorio', verificarjwt, (req, res) => gv.contatos.relatorio(req, res)); // mesmos filtros; formato=pdf limita as linhas
router.get('/contatos_efetuados', verificarjwt, (req, res) => gv.contatos.index(req, res)); // de, ate, empresa, vendedor, cliente, canal, agrupar (nenhum|data|vendedor|cliente), offset, limit

module.exports = router;
