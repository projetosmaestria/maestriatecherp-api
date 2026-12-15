const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_ppcp');
const c = require('../../controllers/ppcp/retrabalho');

// PPCP > Retrabalhos (1048; docs/retrabalhos/decisoes.md). As rotas fixas vêm antes de /:id.

router.get('/', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Retrabalhos das empresas liberadas ao usuário: { total, indicadores: { A, P, E, R }, colunas, data }. Página por <code>start</code>/<code>length</code> (ou <code>offset</code>/<code>limit</code>; -1 = todos, exige 1048.05). <code>somente_total=1</code> devolve só o total e os indicadores.` */
	/* #swagger.parameters['busca'] = { in: 'query', type: 'string', description: 'Número, ID da planilha, pedido, OP, cliente, dealer, cidade, produto, classificação ou descrição.' } */
	/* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A, P, E, R (uma ou várias, separadas por vírgula).' } */
	/* #swagger.parameters['classificacao'] = { in: 'query', type: 'string', description: 'Código da classificação ou &quot;sem&quot;.' } */
	/* #swagger.parameters['dealer'] = { in: 'query', type: 'string', description: 'Código da rede/grupo do cliente ou &quot;sem&quot;.' } */
	/* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Código ou parte do nome do cliente.' } */
	/* #swagger.parameters['data_inicio'] = { in: 'query', type: 'string', description: 'Data da ocorrência (sem ela, de abertura) a partir de (AAAA-MM-DD).' } */
	/* #swagger.parameters['data_fim'] = { in: 'query', type: 'string', description: 'Até (AAAA-MM-DD).' } */
	/* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON; catálogo em GET /retrabalho/filtros). 422 se inválido.' } */
	/* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid (catálogo COLUNAS), separadas por vírgula.' } */
	/* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{&quot;campo&quot;,&quot;ordem&quot;}] ou o nome do campo (com direcao=asc|desc).' } */
	c.listar(req, res);
});
router.get('/filtros', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Catálogos do filtro avançado (campos) e das colunas da grid, filtros prontos e as listas (classificações, dealers, empresas, situações, origens).` */
	c.filtros(req, res);
});
router.get('/analise', verificarjwt, exigir('1048.05'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Mesmos filtros da listagem: totais por classificação (com "Sem classificação"), situação, dealer, cliente, mês, produto e subgrupo, e os custos somados.` */
	c.analise(req, res);
});
router.get('/pedidos', verificarjwt, exigir(['1048.02', '1048.03']), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Busca de pedidos para o retrabalho (número interno, código ou cliente; empresas liberadas; até 30), com a permissão do retrabalho: { data: [{ codigo, id_interna, data_pedido, cliente_nome, cliente_apelido, cliente_cidade, cliente_uf, dealer }] }.` */
	/* #swagger.parameters['busca'] = { in: 'query', type: 'string' } */
	c.pedidos(req, res);
});
router.get('/vinculo', verificarjwt, exigir(['1048.02', '1048.03']), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Pedido (código ou número interno, ex.: 042.26.001-01) ou OP: cliente, dealer, cidade, UF, itens do pedido com as OPs e os retrabalhos anteriores do pedido.` */
	/* #swagger.parameters['pedido'] = { in: 'query', type: 'string' } */
	/* #swagger.parameters['op'] = { in: 'query', type: 'integer' } */
	c.vinculo(req, res);
});
router.post('/importar', verificarjwt, exigir('1048.07'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Importação da planilha de retrabalhos (linhas já lidas pelo front). <code>simular: true</code> devolve linha a linha o que será gravado e os problemas; <code>simular: false</code> grava as linhas sem erro. O ID da planilha não duplica (linha já importada é ignorada, ou atualizada com <code>atualizar: true</code>).` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { simular: true, atualizar: false, linhas: [{ ID: '51V', OP: '042.26.001-01', CLIENTE: '', DEALER: '', CIDADE: '', UF: '', 'DATA ABERTURA': '05/11/2026', 'DATA DA OCORRÊNCIA': '03/11/2026', 'CLASSIFICAÇÃO': 'Produção', 'DESCRIÇÃO DO PRODUTO': 'Placa com risco', STATUS: 'Produção' }] } } */
	c.importar(req, res);
});
router.get('/termo/:termoId/pdf', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `PDF do termo de entrega do retrabalho (dados da empresa, do retrabalho e da entrega, declaração e campos de assinatura). <code>baixar=1</code> para download.` */
	/* #swagger.parameters['baixar'] = { in: 'query', type: 'string', description: '1 = arquivo para download (attachment).' } */
	c.termoPdf(req, res);
});
router.post('/termo/:termoId/reenviar', verificarjwt, exigir('1048.09'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Envia de novo o termo (PDF + pedido de confirmação) pela fila do XKEYchat, opcionalmente para outro celular. Termo confirmado: 422. Sem o XKEYchat ativo na empresa do retrabalho: 409.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { celular: '(48) 99999-9999' } } */
	c.reenviarTermo(req, res);
});
router.post('/termo/:termoId/assinado', verificarjwt, exigir('1048.09'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Anexa o termo assinado (PDF ou foto, até 5 MB) às fotos e arquivos do retrabalho, confirma o termo e passa o retrabalho para Resolvido.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { arquivo: { nome: 'termo-assinado.pdf', conteudo: 'data:application/pdf;base64,...' } } } */
	c.termoAssinado(req, res);
});
router.post('/termo/:termoId/confirmar', verificarjwt, exigir('1048.09'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Confirma o termo manualmente (ex.: o responsável respondeu pelo WhatsApp Web), com a observação de como foi confirmado, e passa o retrabalho para Resolvido.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { observacao: 'Respondeu no WhatsApp em 15/12' } } */
	c.confirmarTermo(req, res);
});
router.get('/anexo/:anexoId', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	c.anexo(req, res);
});
router.delete('/anexo/:anexoId', verificarjwt, exigir('1048.03'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	c.excluirAnexo(req, res);
});
router.post('/', verificarjwt, exigir('1048.02'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Registra o retrabalho. Campos: pedido (código; texto = número interno), op, produto, item, data_ocorrencia, data_abertura, classificacao, descricao, situacao, op_retrabalho, outros_custos, outros_custos_descricao, id_origem, origem (W/A/I) e anexos_novos [{ nome, conteudo }]. Sem a permissão 1048.08 (Alterar situação) a situação é sempre A (Aberto).` */
	c.criar(req, res);
});
router.delete('/', verificarjwt, exigir('1048.04'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Exclui os retrabalhos de <code>ids</code> (query ou corpo), tudo ou nada: 409 com <code>conflitos</code> se algum tiver a OP de retrabalho com movimento.` */
	c.excluir(req, res);
});
router.get('/:id', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	c.ler(req, res);
});
router.get('/:id/resumo', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	c.resumo(req, res);
});
router.get('/:id/custos', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `{ material, horas, custo_hora, mao_obra, outros, total, op_retrabalho, componentes, apontamentos }.` */
	c.custos(req, res);
});
router.get('/:id/anexos', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	c.anexos(req, res);
});
router.post('/:id/anexos', verificarjwt, exigir(['1048.03', '1048.02']), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.parameters['body'] = { in: 'body', schema: { origem: 'A', anexos: [{ nome: 'foto.jpg', conteudo: 'data:image/jpeg;base64,...' }] } } */
	c.incluirAnexos(req, res);
});
router.get('/:id/termos', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Termos de entrega do retrabalho (situação: G aguardando assinatura, A aguardando resposta, C confirmado, D com problema, F falha no envio, X sem resposta em 7 dias), as sugestões para um termo novo (responsável e celular do último termo da obra ou do pedido), se o XKEYchat está ativo e se o usuário tem a 1048.09.` */
	c.termos(req, res);
});
router.post('/:id/termo', verificarjwt, exigir('1048.09'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Gera o termo de entrega (retrabalho Enviado ou Resolvido; senão 422). <code>forma</code>: P só o PDF (GET /retrabalho/termo/:termoId/pdf), X envia o PDF e o pedido de confirmação pela fila do XKEYchat (só com a integração ativa na empresa do retrabalho; a resposta SIM confirma o termo e resolve o retrabalho, outra resposta deixa o termo com problema e avisa no sino), W devolve <code>link_whatsapp</code> (WhatsApp Web) com a mensagem. Celular obrigatório em X e W.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { forma: 'X', data_entrega: '2026-12-15', hora_entrega: '14:30', responsavel: 'Carlos Souza', documento: '', observacao: '', celular: '(48) 99999-9999' } } */
	c.criarTermo(req, res);
});
router.post('/:id/gerar_op', verificarjwt, exigir('1048.06'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Gera a OP de retrabalho pelo serviço oficial de OP (produto do retrabalho, quantidade 1, empresa do retrabalho) e a liga ao registro. Com verificar: true só confere se a OP pode ser criada, sem gravar (200 com pode: true). Recusa: 422 com o motivo em message e a lista em erros (ex.: produto sem roteiro de produção ou sem estrutura, com o caminho do cadastro).` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { quantidade: 1, verificar: false } } */
	c.gerarOp(req, res);
});
router.put('/:id/situacao', verificarjwt, exigir('1048.08'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Muda só a situação (A Aberto, P Em produção, E Enviado, R Resolvido). Exige a permissão 1048.08 (Alterar situação).` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { situacao: 'R' } } */
	c.situacao(req, res);
});
router.put('/:id', verificarjwt, exigir('1048.03'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Altera o retrabalho (campos não enviados ficam como estão). Mudar a situação exige também a permissão 1048.08 (Alterar situação): sem ela, 403.` */
	c.alterar(req, res);
});

module.exports = router;
