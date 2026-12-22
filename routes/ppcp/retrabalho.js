const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_ppcp');
const c = require('../../controllers/ppcp/retrabalho');
const d = require('../../controllers/ppcp/retrabalho_despesa');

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
	/* #swagger.parameters['projeto'] = { in: 'query', type: 'string', description: 'Códigos dos projetos, separados por vírgula, ou &quot;sem&quot;. O projeto é o do pedido (ou, sem pedido, o do pedido de origem da OP).' } */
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
	/* #swagger.description = `Mesmos filtros da listagem (inclusive <code>projeto</code>): totais por classificação (com "Sem classificação"), situação, dealer, cliente, mês, produto, subgrupo e projeto (<code>por_projeto</code> completo, com "Sem projeto" no código 0), os custos somados e <code>projetos</code>: { quantidade (projetos distintos), retrabalhos_com_projeto, sem_projeto }.` */
	/* #swagger.parameters['projeto'] = { in: 'query', type: 'string', description: 'Códigos dos projetos, separados por vírgula, ou &quot;sem&quot;.' } */
	c.analise(req, res);
});
router.get('/busca', verificarjwt, (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Busca leve para vincular um retrabalho no orçamento e na solicitação de compra e no contas a pagar (sem a permissão 1048; só empresas liberadas). Sem texto, os mais recentes. { total, data: [{ codigo, texto, situacao, situacao_nome, pedido, pedido_numero, op, cliente, cidade, uf, produto, classificacao_nome, data_abertura, data_ocorrencia, empresa, descricao }] }.` */
	/* #swagger.parameters['busca'] = { in: 'query', type: 'string', description: 'Número do retrabalho, pedido, OP, cliente, produto, classificação ou descrição.' } */
	/* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A, P, E, R (uma ou várias, separadas por vírgula).' } */
	/* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 50 (padrão 20).' } */
	/* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
	c.busca(req, res);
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
// Despesas do retrabalho (docs/retrabalhos/despesas.md): lançadas sem financeiro; aprovar gera o título a pagar
router.get('/despesas', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Despesas dos retrabalhos das empresas liberadas (fila de aprovação): { total, valor_total, data, permissoes: { lancar, aprovar } }. Padrão: só as aguardando aprovação.` */
	/* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'P aguardando aprovação, A aprovada, R recusada (uma ou várias, por vírgula; vazio = todas). Padrão P.' } */
	/* #swagger.parameters['retrabalho'] = { in: 'query', type: 'integer' } */
	/* #swagger.parameters['fornecedor'] = { in: 'query', type: 'integer' } */
	/* #swagger.parameters['data_inicio'] = { in: 'query', type: 'string', description: 'Data da despesa a partir de (AAAA-MM-DD).' } */
	/* #swagger.parameters['data_fim'] = { in: 'query', type: 'string' } */
	/* #swagger.parameters['busca'] = { in: 'query', type: 'string', description: 'Descrição, documento, fornecedor ou número do retrabalho.' } */
	d.listarTodas(req, res);
});
router.post('/despesas/ler_comprovante', verificarjwt, exigir('1048.10'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Lê a foto do comprovante (cupom NFC-e, DANFE, recibo) na própria API, sem gravar: QR code/código de barras (chave da NF-e/NFC-e) e texto. Devolve { lido, motivo?, sugestao: { fornecedor, fornecedor_nome, documento_emitente, documento_emitente_formatado, nome_emitente, documento, data, valor, chave, modelo }, confianca: { campo: 'certo'|'provavel' }, avisos }. PDF não é lido (lido: false).` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { arquivo: { nome: 'cupom.jpg', conteudo: 'data:image/jpeg;base64,...' } } } */
	d.lerComprovante(req, res);
});
router.post('/despesas/aprovar', verificarjwt, exigir('1048.11'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Aprova as despesas e gera um título a pagar em aberto para cada uma (empresa do retrabalho, fornecedor do comprovante). Os dados do corpo completam o que falta na despesa (plano e centro do corpo valem para todas). Tudo ou nada: 422 com a lista do que falta (fornecedor, vencimento, plano financeiro, centro de custo e as regras do Contas a pagar), 403 no teto de gastos.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { ids: [1, 2], fornecedor: 10, vencimento: '2026-12-30', plano: 5, centro: 3, tipo_pagamento: 0 } } */
	d.aprovar(req, res);
});
router.post('/despesas/recusar', verificarjwt, exigir('1048.11'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Recusa despesas aguardando aprovação, com o motivo (obrigatório). A recusada sai do custo do retrabalho.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { ids: [3], motivo: 'Comprovante ilegível' } } */
	d.recusar(req, res);
});
router.delete('/despesas', verificarjwt, exigir('1048.10'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Exclui as despesas de <code>ids</code> (query ou corpo), tudo ou nada: aprovada não é excluída (409 com <code>conflitos</code>; o título fica no Contas a pagar).` */
	d.excluir(req, res);
});
router.get('/despesa/:despesaId', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	d.ler(req, res);
});
router.put('/despesa/:despesaId', verificarjwt, exigir('1048.10'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Altera a despesa aguardando aprovação (campos não enviados ficam como estão). <code>comprovante</code> troca o arquivo; <code>remover_comprovante: true</code> tira. Aprovada ou recusada: 409.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { data: '2026-12-12', descricao: 'Frete da devolução', valor: '350,00', fornecedor: 10, documento: '4321', vencimento: '', plano: 0, centro: 0, comprovante: { nome: 'recibo.jpg', conteudo: 'data:image/jpeg;base64,...' }, remover_comprovante: false } } */
	d.alterar(req, res);
});
router.delete('/despesa/:despesaId', verificarjwt, exigir('1048.10'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	d.excluir(req, res);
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
	/* #swagger.description = `Registra o retrabalho. Campos: pedido (código; texto = número interno), op, produto, item, data_ocorrencia, data_abertura, classificacao, descricao, situacao, op_retrabalho, id_origem, origem (W/A/I) e anexos_novos [{ nome, conteudo }]. Sem a permissão 1048.08 (Alterar situação) a situação é sempre A (Aberto).` */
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
	/* #swagger.description = `{ material, horas, custo_hora, mao_obra, despesas, despesas_pendentes, despesas_aprovadas, despesas_quantidade, despesas_pendentes_quantidade, outros (= despesas, compatibilidade), gastos_vinculados (contas a pagar vinculadas, fora as das despesas), total, op_retrabalho, componentes, apontamentos }.` */
	c.custos(req, res);
});
router.get('/:id/vinculados', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Orçamentos/pedidos de compra, solicitações de compra e contas a pagar vinculados ao retrabalho (empresas liberadas, até 200 de cada): { orcamentos: [{ codigo, filial, tipo (orcamento|pedido), data, fornecedor, total, situacao }], solicitacoes: [{ codigo, filial, data, produto, descricao, quantidade, situacao }], titulos: [{ codigo, filial, documento, parcela, vencimento, valor, valor_pago, data_pagamento, fornecedor, de_despesa }], gastos_vinculados }. <code>de_despesa</code>: título gerado por uma despesa do retrabalho (não soma de novo em gastos_vinculados).` */
	c.vinculados(req, res);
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
router.get('/:id/despesas', verificarjwt, exigir('1048.01'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Despesas do retrabalho (situação P aguardando aprovação, A aprovada com o título gerado e a situação dele, R recusada), totais (o custo soma pendentes e aprovadas) e as permissões { lancar (1048.10), aprovar (1048.11) }.` */
	d.listar(req, res);
});
router.post('/:id/despesas', verificarjwt, exigir('1048.10'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Lança a despesa (sem gerar financeiro). Obrigatórios: data (não futura), descricao e valor. Opcionais: fornecedor, documento, vencimento, plano, centro, origem (W/A), leitura (o que a leitura do comprovante sugeriu) e comprovante { nome, conteudo } (foto ou PDF até 5 MB).` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { data: '2026-12-12', descricao: 'Frete da devolução', valor: '350,00', fornecedor: 10, documento: '4321', origem: 'A', comprovante: { nome: 'recibo.jpg', conteudo: 'data:image/jpeg;base64,...' } } } */
	d.criar(req, res);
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
router.get('/:id/engenharia', verificarjwt, exigir('1048.06'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Engenharia do produto do retrabalho, para escolher de qual item é a OP de retrabalho: { codigo, produto, truncado, itens }. <code>itens</code> vem na ordem da árvore (o produto do retrabalho no nível 0, até 10 níveis): indice, pai (índice do item acima), nivel, produto, descricao, unidade, fracionavel, quantidade (por unidade do item acima), quantidade_total (por unidade do produto do retrabalho), tem_estrutura, tem_roteiro, pode_op e motivo (Sem estrutura, Sem roteiro, Inativo). 422 se o retrabalho não tem produto.` */
	c.engenharia(req, res);
});
router.post('/:id/gerar_op', verificarjwt, exigir('1048.06'), (req, res) => {
	/* #swagger.tags = ['PPCP'] */
	/* #swagger.description = `Gera a OP de retrabalho pelo serviço oficial de OP (quantidade 1, empresa do retrabalho) e a liga ao registro. <code>produto</code> (opcional): o do retrabalho (padrão) ou um subproduto da engenharia dele, em qualquer nível (GET /retrabalho/:id/engenharia); a OP sai só desse item, com o roteiro e a estrutura dele, e produto fora da engenharia responde 422. Com verificar: true só confere se a OP pode ser criada, sem gravar (200 com pode: true). Recusa: 422 com o motivo em message e a lista em erros (ex.: produto sem roteiro de produção ou sem estrutura, com o caminho do cadastro).` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { produto: 143, quantidade: 1, verificar: false } } */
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
