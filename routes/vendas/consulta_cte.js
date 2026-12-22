const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const cte = require('../../controllers/vendas/consulta_cte');
const cadastro = require('../../controllers/vendas/cte_cadastro');

/* Venda e Faturamento > Vendas > Consulta CTE (permissões 033 - Faturamento - Consultas). Transmitir, consultar na SEFAZ, DACTE, cancelamento, carta de correção, e-mail e recuperação do XML. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Empresas liberadas, séries e transações usadas nos CT-e, situações, o período inicial e o que o usuário pode (excluir: 033.04+033.09; totalizar: 033.22; transmitir, consultar_sefaz e carta: 033.20; cancelar: 033.03; dacte: 033.02). Exige 033.01.' */
	cte.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `CT-e emitidos (principal.cad_cte) das empresas liberadas: texto (número, remetente, emitente, destinatário, tomador,
	   transação, chave ou município de envio/fim), empresa, de/ate (data de saída; padrão os últimos 30 dias), transacao (filial-código), serie,
	   cancelamento (todas|canceladas|nao_canceladas), situacoes (A,N,D,R,C; pendentes e transmitidas sempre entram), ordem, offset, limit. Exige 033.01.` */
	cte.index(req, res);
});
router.get('/lote/conferir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Confere os CT-e marcados antes de uma operação em lote, sem enviar nada: { operacao, prontos, com_pendencia, producao (prontos em ambiente
	   de produção), itens: [{ id, numero, serie, empresa, emitente, tomador, situacao, situacao_nome, ambiente, pronto, pendencias }] }. A execução é feita CT-e a CT-e pelas
	   rotas individuais (transmitir com lote: true, consultar_sefaz e recuperar_xml). 422 sem ids ou com mais de 100. Exige 033.01, 033.20 e 471.01; para transmitir,
	   também 471.02.` */
	/* #swagger.parameters['ids'] = { in: 'query', required: true, type: 'string', description: 'Códigos separados por vírgula (até 100)' } */
	/* #swagger.parameters['operacao'] = { in: 'query', required: true, type: 'string', enum: ['transmitir', 'consultar', 'recuperar_xml'] } */
	cte.conferirLote(req, res);
});
router.get('/lote/divergencias', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Relação de divergências: dos CT-e marcados e ainda não autorizados, os que não podem ser transmitidos e o motivo de cada um:
	   { conferidos, ja_transmitidos (autorizados, denegados ou cancelados), itens: [{ id, numero, serie, emitente, tomador, situacao_nome, pendencias }] }. Exige 033.01, 471.01 e 471.03.` */
	/* #swagger.parameters['ids'] = { in: 'query', required: true, type: 'string', description: 'Códigos separados por vírgula (até 100)' } */
	cte.divergenciasLote(req, res);
});
/* Cadastro do CT-e (services/vendas/cte_cadastro): apoio do formulário, antes de /:id. */
router.get('/cadastro/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Listas do cadastro de CT-e: tipos, serviços (e os que levam CT-e anterior), empresas liberadas, UFs, tomadores, contribuintes, fretes, CST, unidades e medidas da carga, tipos de documento, formas de pagamento, tipos de recebimento, vendedor padrão e limites. Exige 1065.01, 1065.02 ou 033.01.' */
	cadastro.opcoes(req, res);
});
router.get('/cadastro/empresa/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Dados da empresa para o CT-e: UF, cidade, RNTRC, CST padrão, o cadastro dela como cliente (ou null) e as transações que geram CT-e (saída, venda, "Gera CT-e", liberadas ao vendedor) com as séries modelo 57 e a numeração. Exige 1065.01 ou 1065.02.' */
	/* #swagger.parameters['transacao'] = { in: 'query', required: false, type: 'integer', description: 'Transação já gravada no CT-e, que continua na lista' } */
	cadastro.empresa(req, res);
});
router.get('/cadastro/municipios', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Cidades da UF: [{ ibge, nome }]. Exige 1065.01 ou 1065.02.' */
	/* #swagger.parameters['uf'] = { in: 'query', required: true, type: 'string' } */
	cadastro.municipios(req, res);
});
router.get('/cadastro/cfops', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'CFOP da transação para a prestação, pelas regras de CFOP: [{ codigo: "5.353", descricao }] (5 mesma UF, 6 outra UF, 7 exterior). Exige 1065.01 ou 1065.02.' */
	/* #swagger.parameters['filial'] = { in: 'query', required: true, type: 'integer' } */
	/* #swagger.parameters['transacao'] = { in: 'query', required: true, type: 'integer' } */
	/* #swagger.parameters['inicio'] = { in: 'query', required: true, type: 'string', description: 'UF de início da prestação' } */
	/* #swagger.parameters['fim'] = { in: 'query', required: true, type: 'string', description: 'UF de término' } */
	cadastro.cfops(req, res);
});
router.get('/cadastro/parte/:tipo/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Cliente (remetente, destinatário, tomador) ou fornecedor (expedidor, recebedor) com CPF/CNPJ, IE, cidade, contribuinte sugerido, forma e tipo de recebimento padrão e as pendências do cadastro. tipo: cliente ou fornecedor. Exige 1065.01 ou 1065.02.' */
	cadastro.parte(req, res);
});
router.get('/cadastro/nota/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Nota de saída do SAX para começar o CT-e: { documento, remetente, destinatario, inicio, fim, tomador, frete, veiculo, veiculo_placa, carga: { valor, produto, itens }, avisos (inclusive se ela já está em outro CT-e) }. 404 de empresa não liberada; 422 cancelada ou sem chave. Exige 1065.01 ou 1065.02.' */
	cadastro.nota(req, res);
});
router.post('/cadastro/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Lê o XML de uma NF-e e devolve o mesmo formato da nota do SAX, com as partes achadas no cadastro de clientes pelo CNPJ/CPF (avisos quando não há). Com o XML de um CT-e (normal ou substituto),
	   devolve o CT-e anterior da subcontratação ou do redespacho: { documento (tipo CTE), notas, servico, remetente, destinatario, expedidor, recebedor, tomador: '4', tomador_cliente (quem emitiu o CT-e),
	   inicio, fim, carga, avisos }. servico: 1 subcontratação (padrão), 2 redespacho, 3 redespacho intermediário. Não grava nada. Exige 1065.01 ou 1065.02.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { xml: '<nfeProc>...</nfeProc>', servico: '1' } } */
	cadastro.xml(req, res);
});
router.get('/cadastro/origem/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `CT-e a complementar ou a substituir, no formato do cadastro, para preencher o novo: mais avisos e a observacao_substituicao sugerida. 422 { message, erros } quando não serve:
	   não autorizado, já substituído, já complementado (na substituição) ou emitido há mais de 12 meses (no complemento). Exige 1065.01 ou 1065.02.` */
	/* #swagger.parameters['tipo'] = { in: 'query', required: true, type: 'string', description: '1 complemento de valores, 3 substituição' } */
	/* #swagger.parameters['cte'] = { in: 'query', required: false, type: 'integer', description: 'CT-e que está sendo alterado, para não contar como uso' } */
	cadastro.origem(req, res);
});
/* CT-e em lote a partir das notas de saída (services/vendas/cte_cadastro/lote_notas.js). */
router.get('/cadastro/lote/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Listas da geração de CT-e em lote: formas de calcular o frete, quem paga o frete e o limite de notas por vez. Exige 1065.01.' */
	cadastro.loteOpcoes(req, res);
});
router.get('/cadastro/lote/notas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `NF-e de saída autorizadas para gerar CT-e, com a mesma visibilidade do gerenciador de faturamentos (empresas liberadas, vendedor, transações): { total, notas: [{ codigo, numero, filial,
	   emissao, total, frete, frete_nome, destinatario, cidade, uf, cte (número do CT-e que vale em que a nota já está, ou null) }] }. Sem com_cte=S, só as que não estão em CT-e. Exige 1065.01.` */
	/* #swagger.parameters['de'] = { in: 'query', required: true, type: 'string', description: 'Emissão da nota a partir de (AAAA-MM-DD)' } */
	/* #swagger.parameters['ate'] = { in: 'query', required: true, type: 'string', description: 'Emissão da nota até (AAAA-MM-DD)' } */
	/* #swagger.parameters['filial'] = { in: 'query', required: false, type: 'integer', description: 'Empresa que emitiu a nota' } */
	/* #swagger.parameters['texto'] = { in: 'query', required: false, type: 'string', description: 'Número, destinatário ou cidade' } */
	/* #swagger.parameters['com_cte'] = { in: 'query', required: false, type: 'string', enum: ['S', 'N'] } */
	/* #swagger.parameters['offset'] = { in: 'query', required: false, type: 'integer' } */
	/* #swagger.parameters['limit'] = { in: 'query', required: false, type: 'integer', description: 'Até 100 (padrão 50)' } */
	cadastro.loteNotas(req, res);
});
router.post('/cadastro/lote/conferir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Simula os CT-e do lote, sem numerar nem gravar: { itens: [{ id, notas, remetente, destinatario, tomador, carga, cfop, cfops, frete, parcelas (quantidade), pendencias, avisos }],
	   recusadas: [{ nota, numero, motivo }], total_frete, notas }. Frete 0 e CFOP vazio não são pendências: informe os dois em /cadastro/lote/gerar. config.juntar: true faz um CT-e por remetente, destinatário e
	   pagador; config.frete.tipo: PERCENTUAL_NOTA, PERCENTUAL_CARGA, POR_UNIDADE, FIXO ou TOTAL; config.tomador.papel: vazio (pelo frete da nota), 0 remetente, 3 destinatário ou 4 outro cliente; config.cfop: os
	   três últimos dígitos; config.unidade: a que substitui a que o CT-e não aceita; config.recebimento zerado usa o cadastro de quem paga. Até 100 notas. 422 { message, erros }. Exige 1065.01.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { notas: [101, 102], config: {
		filial: 2, transacao: 57, serie: 35, data_emissao: '2026-12-22', data_saida: '2026-12-22', data_previsao: '', vendedor: 1, rntrc: '45879012', juntar: false,
		frete: { tipo: 'PERCENTUAL_CARGA', valor: 4, unidade: '', minimo: 0 }, servico: { servico: 0, descricao: 'Frete' }, tomador: { papel: '', cliente: 0 }, cfop: '353', unidade: '',
		recebimento: { forma: 0, tipo: 0 }, motorista: 0, veiculo: 0, observacoes: ''
	} } } */
	cadastro.loteConferir(req, res);
});
router.post('/cadastro/lote/gerar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Grava um CT-e do lote (um item da conferência), com o frete e o CFOP informados; não transmite. As partes, a carga e as parcelas saem das notas e da configuração. 201 como no POST /consulta_cte;
	   409 quando a nota já está num CT-e que vale; 422 { message, erros }. Exige 1065.01.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { notas: [101], frete: 180.5, cfop: '5.353', config: {
		filial: 2, transacao: 57, serie: 35, data_emissao: '2026-12-22', data_saida: '2026-12-22', data_previsao: '', vendedor: 1, rntrc: '45879012', juntar: false,
		frete: { tipo: 'PERCENTUAL_CARGA', valor: 4, unidade: '', minimo: 0 }, servico: { servico: 0, descricao: 'Frete' }, tomador: { papel: '', cliente: 0 }, cfop: '353', unidade: '',
		recebimento: { forma: 0, tipo: 0 }, motorista: 0, veiculo: 0, observacoes: ''
	} } } */
	cadastro.loteGerar(req, res);
});
router.post('/cadastro/parcelas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Parcelas do frete pela forma de pagamento ou pela quantidade, dias da primeira e intervalo. Não grava. Devolve { forma, parcelas: [{ parcela, valor, vencimento, tipo }] }. Exige 1065.01 ou 1065.02.' */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { total: 890, base: '2026-12-22', forma: 3, quantidade: 1, dias: 0, intervalo: 30, tipo: 2 } } */
	cadastro.parcelas(req, res);
});
router.post('/cadastro/impostos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Calcula os impostos do que está na tela (o mesmo corpo do POST), sem gravar: { pronto: false, faltam } ou { pronto: true, icms, pis_cofins, ibscbs, nomes (regras usadas), avisos, erros }.
	   Com impostos.calcular, valem as regras de ICMS, PIS/COFINS e IBS/CBS do CT-e; imposto sem regra usa o digitado. Exige 1065.01 ou 1065.02.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { filial: 2, destinatario: 9, inicio: { uf: 'PR' }, fim: { uf: 'PR' }, servicos: [{ valor: 890 }], impostos: { calcular: true } } } */
	cadastro.impostos(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Inclui um CT-e rodoviário (não transmite: use /:id/transmitir). tipo: 0 normal, 1 complemento de valores, 3 substituição (os dois últimos com referencia, o código do CT-e de origem).
	   servico: 0 normal, 1 subcontratação, 2 redespacho, 3 redespacho intermediário (de 1 a 3, com o CT-e anterior em documentos, tipo CTE, e o emissor dele como tomador). Os impostos são calculados na API e o número sai da série. Se a transação gera financeiro, as parcelas viram
	   recebimentos do tomador na mesma transação. 201 { codigo, numero, titulos, avisos, message }; 422 { message, erros } com todos os problemas; 409 número repetido. Exige 1065.01.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: {
		tipo: '0', servico: '0', referencia: 0, observacao_substituicao: '', filial: 2, transacao: 57, serie: 35, numero: 0, data_emissao: '2026-12-22', data_saida: '2026-12-22', data_previsao: '2026-12-24', vendedor: 1, cfop: '5.353',
		envio: { uf: 'PR', municipio: 4113700 }, inicio: { uf: 'PR', municipio: 4115200 }, fim: { uf: 'PR', municipio: 4113700 },
		remetente: 7, destinatario: 9, expedidor: 0, recebedor: 0, tomador: { papel: '0', cliente: 0, contribuinte: '1' }, retira: true, modalidade_frete: 'C',
		servicos: [{ servico: 0, descricao: 'Frete peso', valor: 890 }],
		documentos: [{ nota: 0, tipo: 'NFE', chave: '', numero: '18452', data_emissao: '2026-12-22', total: 18452.3, emissor: { nome: '', cnpj: '', ie: '', uf: 'PR' } }],
		carga: { valor: 18452.3, produto: 'Materiais elétricos', outras: '', itens: [{ quantidade: 1250, unidade: 'KG', tipo_medida: 'PESO BRUTO' }] },
		rntrc: '45879012', observacoes: '', motorista: 0, veiculo: 0,
		impostos: { calcular: true, icms: { cst: 99, base: 0, aliquota: 0, reducao: 0, beneficio: '' }, pis_cofins: { base: 0, aliq_pis: 0, aliq_cofins: 0 } },
		parcelas: [{ valor: 890, vencimento: '2027-01-21', tipo: 2 }], forma: { parcelas: 1, dias_primeira: 30, intervalo: 30 }
	} } */
	cadastro.create(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Detalhe do CT-e: transmissão, tomador e partes, serviços, documentos, itens da carga, eventos, parcelas, XML guardados, o que impede excluir, usa_sysnf (a empresa emite CT-e pelo SysNF) e pode. Exige 033.01.' */
	cte.detalhe(req, res);
});
router.get('/:id/edicao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'CT-e no formato do cadastro, com editavel e motivo_bloqueio (só não transmitido ou rejeitado, rodoviário, sem parcela recebida nem boleto registrado). Exige 033.01.' */
	cadastro.edicao(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Altera o CT-e não transmitido ou rejeitado (mesmo corpo do POST; empresa e série não mudam). Os recebimentos em aberto são refeitos. 409 quando já foi transmitido, ou alguma parcela
	   foi recebida ou tem boleto registrado; 422 com a lista de problemas. Exige 1065.02.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { transacao: 57, cfop: '5.353', servicos: [{ servico: 0, descricao: 'Frete peso', valor: 890 }] } } */
	cadastro.update(req, res);
});
router.get('/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'XML guardado do CT-e (xml_cte); tipo=carta baixa o da carta de correção e tipo=cancelamento o do cancelamento (guardado no SysNF; 404 se o CT-e foi cancelado pelo desktop). Exige 033.01.' */
	cte.xml(req, res);
});
router.get('/:id/previa_emissao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Confere o CT-e antes de transmitir pelo SysNF, sem enviar: { pronto, pendencias (configuração da empresa, situação e cadastro), erros, configuracao, situacao, usa_sysnf, ambiente, numero, serie, corpo (o que seria enviado ao SysNF) }. Só modal rodoviário; tipos normal, complemento e substituto. Exige 033.01 e 033.20.' */
	cte.previaEmissao(req, res);
});
router.get('/:id/contingencia', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Confere o CT-e e a situação da SEFAZ antes de transmitir em contingência, sem enviar: { pronto, pendencias, ambiente, numero, serie,
	   sefaz: { uf, normal, contingencia: { em_operacao, autorizador (SVC-RS ou SVC-SP, conforme a UF), mensagem, previsao_retorno } }, liberada (a SVC está ativa),
	   limites da justificativa }. Com pendências, sefaz vem null. Exige 033.01 e 033.20.` */
	cte.previaContingencia(req, res);
});
router.post('/:id/transmitir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Transmite o CT-e pelo SysNF (POST /api/v1/cte/emitir) e grava o resultado em cad_cte e o XML em xml_cte. 200 { situacao: 'A', chave_acesso,
	   protocolo, ambiente, xml_gravado, email }; em produção, se a empresa envia o CT-e por e-mail ao autorizar, email traz { enviado_para } ou { erro } (senão, null). Erros { message, erros, situacao, codigo }: 409 já transmitido, em transmissão, pendente, empresa sem CT-e no SysNF
	   (codigo cte_nao_habilitado) ou ambiente divergente; 422 cadastro incompleto ou rejeitado (situacao R) ou denegado (D); 504 sem resposta conclusiva
	   (situacao P: use consultar_sefaz, nunca transmita de novo); 502/503 falha do SysNF. Corpo opcional { lote: true (transmissão em lote: exige também 471.01 e 471.02 e sai assim no log), email: false
	   (não envia o e-mail automático), contingencia: { justificativa (15 a 250 caracteres) } (transmite na SEFAZ virtual de contingência da UF; 409 svc_indisponivel se ela não está ativa) }. Exige 033.01 e 033.20.` */
	/* #swagger.parameters['body'] = { in: 'body', required: false, schema: { lote: true, email: true, contingencia: { justificativa: 'SEFAZ do estado sem resposta desde as 10h' } } } */
	cte.transmitir(req, res);
});
router.post('/:id/consultar_sefaz', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Consulta a situação do CT-e na SEFAZ pelo SysNF (vale também para o transmitido pelo desktop) e atualiza o cad_cte: autorizado completa
	   os dados e guarda o XML, cancelado marca C e exclui os títulos em aberto (titulos_excluidos, titulos_mantidos), denegado D e "não consta" libera a transmissão que ficou pendente. 200 { situacao, situacao_sefaz, mensagem,
	   atualizado, chave_acesso, protocolo, cstat, motivo, ambiente }. Exige 033.01 e 033.20.` */
	cte.consultarSefaz(req, res);
});
router.get('/:id/dacte', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'DACTE em PDF (inline) pelo SysNF: o do SysNF ou, para o CT-e transmitido pelo desktop ou cancelado, gerado do XML guardado. Não sai para CT-e não transmitido, rejeitado ou em transmissão, nem de série de terceiros ou sem impressão. Exige 033.01 e 033.02.' */
	cte.dacte(req, res);
});
router.get('/:id/cancelamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Confere o cancelamento, sem enviar: { pode, impedimentos, numero, serie, ambiente, limites (da justificativa), titulos (a receber em aberto,
	   que serão excluídos), tem_carta }. Impede: CT-e não autorizado ou já cancelado, de substituição, com título recebido ou com boleto registrado no banco.
	   Exige 033.01 e 033.03.` */
	cte.previaCancelamento(req, res);
});
router.post('/:id/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Cancela o CT-e na SEFAZ pelo SysNF (vale também para o transmitido pelo desktop), marca o cad_cte como cancelado e exclui os títulos em aberto
	   das parcelas. Corpo { justificativa } de 15 a 255 caracteres. 200 { situacao: 'C', protocolo, titulos_excluidos, titulos_mantidos, recuperado, fora_do_prazo }.
	   409 impedido (erros); 422 justificativa inválida ou recusado pela SEFAZ (codigo evento_recusado); 504 sem resposta conclusiva (codigo evento_pendente:
	   repetir é seguro). Exige 033.01 e 033.03.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { justificativa: 'Frete contratado em duplicidade' } } */
	cte.cancelar(req, res);
});
router.get('/:id/titulos_substituido', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `No CT-e de substituição, os títulos a receber em aberto do CT-e original, sem alterar nada: { pode, impedimentos, numero, serie, original
	   (id, numero, serie), titulos (podem ser cancelados), titulos_mantidos (recebidos ou com boleto registrado, com o motivo) }. Impede: substituto não autorizado ou de
	   homologação e original que não está no SAX. 422 se o CT-e não é de substituição. Exige 033.01 e 033.03.` */
	cte.previaTitulosSubstituido(req, res);
});
router.post('/:id/titulos_substituido', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Exclui os títulos em aberto do CT-e original confirmados pelo usuário, depois que a SEFAZ autorizou o substituto. Devolve { original,
	   titulos_excluidos, titulos_mantidos }. O recebido ou com boleto registrado no banco não é excluído. 422 com o que impede; 409 se os títulos mudaram.
	   Exige 033.01 e 033.03.`
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { titulos: [1234] } } */
	cte.cancelarTitulosSubstituido(req, res);
});
router.get('/:id/carta_correcao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Dados para a carta de correção: { pode, impedimentos, sequencia (a próxima), ultima, correcoes (as da última carta), grupos (campos que podem ser
	   corrigidos, com o valor atual do XML), limites, numero, serie, ambiente }. Exige 033.01 e 033.20.` */
	cte.previaCarta(req, res);
});
router.post('/:id/carta_correcao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Envia a carta de correção pelo SysNF. Corpo { correcoes: [{ grupo, campo, valor }] }: a carta nova substitui a anterior, então envie todas as
	   correções que devem valer. 200 { sequencia, protocolo, correcoes, recuperado }. 409 CT-e não autorizado, cancelado ou com 20 cartas; 422 correção inválida
	   (erros) ou recusada pela SEFAZ; 504 sem resposta conclusiva (repetir é seguro). Exige 033.01 e 033.20.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { correcoes: [{ grupo: 'rem', campo: 'xLgr', valor: 'Rua Nova' }] } } */
	cte.enviarCarta(req, res);
});
router.get('/:id/carta_correcao/pdf', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Carta de correção mais recente em PDF (inline), gerada pelo SysNF a partir do XML guardado (do SAX Web ou do desktop). 404 sem carta. Exige 033.01 e 033.02.' */
	cte.pdfCarta(req, res);
});
router.get('/:id/email', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Prévia do envio por e-mail: { pode, impedimentos, para (e-mail fiscal do tomador ou, sem ele, o do cadastro), do_cadastro_fiscal, tomador,
	   email_empresa, envio_anterior, remetente, dacte (se o PDF vai junto), ambiente, numero, serie, limites }. Impede: CT-e não autorizado ou cancelado, XML não guardado
	   ou sem o protocolo e conta de e-mail da empresa incompleta. Exige 033.01 e 033.20.` */
	cte.previaEmail(req, res);
});
router.post('/:id/email', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Envia o XML autorizado e o DACTE (se a empresa gera o PDF) pela conta de notas e documentos da empresa e grava a data do envio. Corpo
	   { para (até 10 e-mails separados por ponto e vírgula), mensagem }. 200 { enviado_para, data_envio, dacte, aviso, assunto }. 409 impedido (erros); 422 e-mail
	   inválido ou empresa sem conta; 502 o servidor de e-mail recusou (codigo email_recusado). Exige 033.01 e 033.20.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { para: 'fiscal@exemplo.com.br', mensagem: 'Segue o CT-e da coleta.' } } */
	cte.enviarEmail(req, res);
});
router.post('/:id/recuperar_xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Recupera o XML autorizado do CT-e e guarda no SAX: do arquivo enviado (assinatura conferida), do SysNF ou juntando o protocolo da SEFAZ ao
	   CT-e assinado. Corpo { arquivo: texto do XML (opcional) }. 200 { gravado, origem (guardado|arquivo|sysnf|sefaz), protocolo, mensagem }. 404 com codigo
	   xml_nao_encontrado: só o arquivo resolve; 409 CT-e sem resposta da SEFAZ; 422 arquivo de outro CT-e, alterado ou que não é CT-e; 503 a SEFAZ não devolveu o
	   protocolo. Exige 033.01 e 033.20.` */
	/* #swagger.parameters['body'] = { in: 'body', required: false, schema: { arquivo: '<cteProc>...</cteProc>' } } */
	cte.recuperarXml(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Exclui o CT-e não transmitido ou rejeitado, sem título recebido, com serviços, documentos, itens, XML, eventos, títulos em aberto e parcelas. Exige 033.04 e 033.09.' */
	cte.excluir(req, res);
});

module.exports = router;
