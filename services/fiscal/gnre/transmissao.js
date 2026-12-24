const b = require('../dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const r = require('./regras');
const m = require('./mensagens');
const portal = require('./portal');
const { ErroGnre, guias, exigirEstrutura } = require('./guia');

/*
 * Transmissão da guia GNRE ao portal, consulta do resultado e PDF (docs/gnre/01_levantamento.md, decisões 1, 8 e 9).
 *
 * O processamento do portal é assíncrono: o envio devolve um recibo e o resultado sai na consulta, pelo menos 30 segundos
 * depois. Para não perder nem duplicar guia:
 *   1. o XML e o número do lote são gravados ANTES do envio, com a nota travada;
 *   2. se o portal com certeza não recebeu, a guia volta a ser como era;
 *   3. se não dá para saber (sem resposta), ela fica "Enviada, sem resposta" e só é reenviada com a confirmação do usuário;
 *   4. com recibo, só pode ser consultada até sair o resultado.
 * XML_ENVIO, XML_RESPOSTA, códigos e lote seguem o formato do desktop, que continua consultando e imprimindo as mesmas guias.
 * Diferença do desktop: só vai a inscrição estadual do destinatário (com a do emitente, que é de outra UF, o portal recusa).
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const { num, texto } = r;

/** Tudo que o XML da guia precisa. */
async function dadosDaGuia(codigoNota, codigoGuia, t = null) {
	const [d] = await b.consultar(`SELECT g.ID guia, g.TIPO_IMPOSTO tipo_imposto, IFNULL(g.TRANSMITIR_INSCRICAO_ESTADUAL, 'N') transmitir_ie, CAST(g.PERIODO_REFERENCIA_APURACAO AS CHAR) periodo,
			g.MES_REFERENCIA mes, g.ANO_REFERENCIA ano, DATE_FORMAT(g.DATA_DESPACHO_ADUANEIRO, '%Y-%m-%d') despacho, g.NUMERO_LOTE lote,
			TRIM(rc.CODIGO) receita, TRIM(dt.CODIGO) detalhamento, TRIM(pr.CODIGO) produto, TRIM(dc.CODIGO) documento, dc.TIPO_DOCUMENTO documento_tipo, TRIM(ce.CODIGO) extra_codigo, ce.TIPO_CAMPOEXTRA extra_tipo,
			p.CODIGO conta, p.VALOR valor, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') vencimento, DATE_FORMAT(NOW(), '%Y-%m-%d') hoje,
			nf.FILIAL filial, nf.NUMERO_NF numero, TRIM(IFNULL(nf.CHAVE_NFE, '')) chave, TRIM(IFNULL(nf.SITUACAO_NFE, 'N')) situacao_nfe, IFNULL(nf.CANCELADA, 'N') cancelada, UPPER(TRIM(nf.ESTADO_CLI_FOR)) uf,
			DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d') emissao, nf.OBSERVACOES observacoes, nf.CODIGO_IBGE_CLI_FOR ibge_nota,
			c.NOME cliente_nome, c.CPF cliente_documento, c.RG cliente_ie, c.COD_CIDADE_IBGE cliente_ibge,
			e.RAZAO_SOCIAL emitente_razao, e.CNPJ emitente_cnpj, e.ENDERECO emitente_endereco, e.NUMERO emitente_numero, e.CEP emitente_cep, e.TELEFONE emitente_telefone, UPPER(TRIM(e.ESTADO)) emitente_uf, e.COD_CIDADE_IBGE emitente_ibge
		FROM ${PRI()}.gnre g
		JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = g.NOTA_FISCAL_ID
		JOIN ${PRI()}.empresas e ON e.FILIAL = nf.FILIAL
		LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C'
		LEFT JOIN ${FIN()}.ct_pagar p ON p.CODIGO = g.CONTA_PAGAR_ID
		LEFT JOIN ${PRI()}.receitas_gnre rc ON rc.ID = g.RECEITA_GNRE_ID
		LEFT JOIN ${PRI()}.detalhamentos_gnre dt ON dt.ID = g.DETALHAMENTO_GNRE_ID
		LEFT JOIN ${PRI()}.produtos_gnre pr ON pr.ID = g.PRODUTO_GNRE_ID
		LEFT JOIN ${PRI()}.documentos_gnre dc ON dc.ID = g.DOCUMENTO_GNRE_ID
		LEFT JOIN ${PRI()}.campoextra_gnre ce ON ce.ID = dc.CAMPOEXTRA_GNRE_ID
		WHERE g.NOTA_FISCAL_ID = :nota AND g.ID = :guia`, { nota: num(codigoNota), guia: num(codigoGuia) }, t);
	return d || null;
}

const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '');

/** Valor do campo extra exigido pelo documento de origem. O desktop mandava a emissão no lugar do despacho. */
const VALOR_EXTRA = {
	CHAVE_NFE: (d) => m.soDigitos(d.chave), DATA_EMISSAO: (d) => d.emissao, DATA_DESPACHO_ADUANEIRO: (d) => d.despacho,
	INFORMACAO_COMPLEMENTAR: (d) => m.limpo(d.observacoes, 100), OBSERVACAO: (d) => m.limpo(d.observacoes, 100),
};

/** Pendências que o portal recusaria (lista vazia = pode enviar). */
function pendencias(d) {
	const p = [];
	const cliente = m.soDigitos(d.cliente_documento);
	if (d.cancelada === 'S' || ['C', 'D'].includes(d.situacao_nfe)) p.push('A nota está cancelada ou denegada.');
	if (!num(d.conta)) p.push('A conta a pagar da guia não existe mais.');
	else {
		if (!(num(d.valor) > 0)) p.push('A conta a pagar da guia está sem valor.');
		if (!d.vencimento) p.push('A conta a pagar da guia está sem vencimento.');
		else if (d.vencimento < d.hoje) p.push(`O vencimento da guia (${dataBr(d.vencimento)}) já passou. Altere o vencimento na conta a pagar.`);
	}
	if (!/^\d{6}$/.test(texto(d.receita))) p.push(d.receita ? 'O código da receita precisa ter 6 dígitos (cadastro de receitas da GNRE).' : 'Informe a receita em Alterar dados.');
	if (!/^\d{2}$/.test(texto(d.documento))) p.push(d.documento ? 'O código do documento de origem precisa ter 2 dígitos (cadastro de documentos da GNRE).' : 'Informe o documento de origem em Alterar dados.');
	if (d.detalhamento && !/^\d{6}$/.test(d.detalhamento)) p.push('O código do detalhamento precisa ter 6 dígitos (cadastro de detalhamentos da GNRE).');
	if (d.produto && !/^[1-9]\d{0,3}$/.test(d.produto)) p.push('O código do produto da GNRE precisa ser um número de 1 a 9999.');
	const exigeChave = (d.documento && d.documento_tipo !== 'NUMERO_NOTA_FISCAL') || d.extra_tipo === 'CHAVE_NFE';
	if (exigeChave && !/^\d{44}$/.test(m.soDigitos(d.chave))) p.push('A guia leva a chave da NF-e, e a nota ainda não tem chave. Transmita a NF-e primeiro.');
	else if (d.extra_tipo && d.extra_tipo !== 'CHAVE_NFE' && !VALOR_EXTRA[d.extra_tipo](d)) {
		p.push(d.extra_tipo === 'DATA_DESPACHO_ADUANEIRO' ? 'Informe a data do despacho aduaneiro em Alterar dados.' : 'O documento de origem exige um campo a mais, e a nota está sem observações.');
	}
	if (m.soDigitos(d.emitente_cnpj).length !== 14) p.push('O CNPJ da empresa está incompleto no cadastro.');
	if (!m.limpo(d.emitente_razao, 60) || !m.limpo(d.emitente_endereco, 60) || !m.municipio(d.emitente_ibge) || m.soDigitos(d.emitente_cep).length !== 8) p.push('Complete razão social, endereço, cidade e CEP no cadastro da empresa.');
	if (![11, 14].includes(cliente.length) || !m.limpo(d.cliente_nome, 60)) p.push('Complete o nome e o CPF ou CNPJ do cliente.');
	if (!m.municipio(d.ibge_nota) && !m.municipio(d.cliente_ibge)) p.push('A cidade do cliente está sem o código do IBGE.');
	return p;
}

function xmlDaGuia(d, identificador) {
	const ref = r.referenciaDaEmissao(d.emissao);
	return m.guia({
		uf: d.uf, receita: d.receita, detalhamento: d.detalhamento, produto: d.produto, periodo: d.periodo, mes: num(d.mes) || ref.mes, ano: num(d.ano) || ref.ano,
		vencimento: d.vencimento, valor: d.valor, identificador,
		documento: { tipo: d.documento, valor: d.documento_tipo === 'NUMERO_NOTA_FISCAL' ? String(num(d.numero)) : m.soDigitos(d.chave) },
		emitente: { cnpj: d.emitente_cnpj, razao: d.emitente_razao, endereco: [texto(d.emitente_endereco), texto(d.emitente_numero)].filter(Boolean).join(', '), ibge: d.emitente_ibge, uf: d.emitente_uf, cep: d.emitente_cep, telefone: d.emitente_telefone },
		destinatario: { documento: d.cliente_documento, ie: d.transmitir_ie === 'S' ? d.cliente_ie : '', nome: d.cliente_nome, ibge: m.municipio(d.ibge_nota) ? d.ibge_nota : d.cliente_ibge },
		campoExtra: d.extra_tipo ? { codigo: d.extra_codigo, valor: VALOR_EXTRA[d.extra_tipo](d) } : null,
	});
}

async function umaGuia(codigoNota, codigoGuia, t = null) {
	const [g] = num(codigoGuia) ? await guias(codigoNota, { guia: codigoGuia, t }) : [];
	if (!g) throw new ErroGnre(404, 'Guia GNRE não encontrada nesta nota.');
	return g;
}

/** Ambiente em que a guia foi enviada: a marca de testes manda; sem ela, o dos parâmetros. */
const ambienteDaGuia = (g, ambiente) => (r.emTestes(g) ? 2 : ambiente);
const comAmbiente = (descricao, ambiente) => `${texto(descricao)}${Number(ambiente) === 1 ? '' : r.MARCA_TESTES}`;

async function ambienteDaEmpresa(filial) {
	const [p] = await b.consultar(`SELECT ID id, AMBIENTE ambiente FROM ${PRI()}.parametro_gnre WHERE EMPRESA_ID = :f ORDER BY ID LIMIT 1`, { f: num(filial) });
	return p ? { id: num(p.id), ambiente: p.ambiente === 'PRODUCAO' ? 1 : 2 } : null;
}

function paraErro(e) {
	return e instanceof portal.ErroPortal ? new ErroGnre(e.status, e.message) : e;
}

/** Transmite a guia. Devolve { antes, guia, mensagem }: a guia sai com o recibo, e o resultado vem na consulta. */
async function transmitir(codigoNota, codigoGuia, { usuario = null, confirmarReenvio = false } = {}) {
	await exigirEstrutura();
	const d0 = await dadosDaGuia(codigoNota, codigoGuia);
	if (!d0) throw new ErroGnre(404, 'Guia GNRE não encontrada nesta nota.');
	const parametro = await ambienteDaEmpresa(d0.filial);
	if (!parametro) throw new ErroGnre(422, 'Escolha o ambiente do Portal GNRE em Empresas > Parâmetros da empresa > Guia GNRE.');
	let certificado;
	try { certificado = await portal.certificadoDaEmpresa(d0.filial); } catch (e) { throw paraErro(e); }

	// 1. Confere e grava o que vai ser enviado, com a nota travada (dois envios ao mesmo tempo não passam daqui)
	const preparo = await b.emTransacao(null, async (t) => {
		await b.consultar(`SELECT CODIGO FROM ${PRI()}.cad_nf WHERE CODIGO = :n FOR UPDATE`, { n: num(codigoNota) }, t);
		const antes = await umaGuia(codigoNota, codigoGuia, t);
		const d = await dadosDaGuia(codigoNota, codigoGuia, t);
		const motivo = r.motivoSemTransmitir(antes, d.uf, parametro.ambiente === 1);
		if (motivo) throw new ErroGnre(409, motivo);
		if (antes.situacao === 'SEM_RESPOSTA' && !confirmarReenvio) {
			throw new ErroGnre(409, 'O último envio desta guia ficou sem resposta, e o portal pode ter recebido. Confira no site do Portal GNRE antes de transmitir de novo.', [], { confirmar_reenvio: true });
		}
		const lista = pendencias(d);
		if (lista.length) throw new ErroGnre(422, `A guia não pode ser transmitida:<br>- ${lista.join('<br>- ')}`, lista);
		let lote = num(d.lote);
		if (!lote) {
			const [p] = await b.consultar(`SELECT ULTIMO_LOTE_TRANSMITIDO ultimo FROM ${PRI()}.parametro_gnre WHERE ID = :id FOR UPDATE`, { id: parametro.id }, t);
			lote = num(p.ultimo) + 1;
			await b.executar(`UPDATE ${PRI()}.parametro_gnre SET ULTIMO_LOTE_TRANSMITIDO = :lote WHERE ID = :id`, { lote, id: parametro.id }, t);
		}
		const xml = xmlDaGuia(d, lote);
		const [original] = await b.consultar(`SELECT XML_ENVIO xml_envio, XML_RESPOSTA xml_resposta, CODIGO_RETORNO codigo, DESCRICAO_RETORNO descricao, RECIBO_RETORNO recibo, PROTOCOLO_RETORNO protocolo FROM ${PRI()}.gnre WHERE ID = :id`, { id: antes.id }, t);
		await b.executar(`UPDATE ${PRI()}.gnre SET XML_ENVIO = :xml, XML_RESPOSTA = '', CODIGO_RETORNO = '', DESCRICAO_RETORNO = '', RECIBO_RETORNO = '', PROTOCOLO_RETORNO = '', NUMERO_LOTE = :lote WHERE ID = :id`, { xml, lote, id: antes.id }, t);
		return { antes, original, xml, lote, filial: num(d.filial) };
	});
	const { antes, original, xml } = preparo;
	// Só mexe na guia se ela ainda é a deste envio
	const gravar = (campos) => b.executar(`UPDATE ${PRI()}.gnre SET ${Object.keys(campos).map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :id AND XML_ENVIO = :enviado AND IFNULL(RECIBO_RETORNO, '') = ''`, { ...campos, id: antes.id, enviado: xml });
	const devolver = () => gravar({ XML_ENVIO: original.xml_envio, XML_RESPOSTA: original.xml_resposta, CODIGO_RETORNO: original.codigo, DESCRICAO_RETORNO: original.descricao, RECIBO_RETORNO: original.recibo, PROTOCOLO_RETORNO: original.protocolo });

	// 2. Envia
	let recibo;
	try {
		const resposta = await portal.chamar('RECEPCAO', m.lote([xml]), { filial: preparo.filial, ambiente: parametro.ambiente, usuario, certificado, ler: m.lerRecibo });
		recibo = m.lerRecibo(resposta);
	} catch (e) {
		if (e instanceof m.FalhaPortal) recibo = { codigo: '199', descricao: e.message, recibo: '' };
		else if (e instanceof portal.ErroPortal && e.recebida === false) { await devolver(); throw paraErro(e); } else {
			if (!(e instanceof portal.ErroPortal)) console.error('[gnre] resposta do envio:', e.message);
			throw new ErroGnre(502, `${e instanceof portal.ErroPortal ? e.message : 'O Portal GNRE devolveu uma resposta que não foi reconhecida.'} A guia pode ter sido recebida: confira no site do portal antes de transmitir de novo.`, [], { sem_resposta: true });
		}
	}

	// 3. Recusada na chegada (sem recibo): nada ficou no portal, a guia pode ser corrigida ou excluída
	if (!recibo.recibo) {
		const descricao = [recibo.codigo, recibo.descricao].filter(Boolean).join(' - ') || 'O portal não aceitou o lote.';
		await gravar({ XML_ENVIO: '', CODIGO_RETORNO: /^\d{3}$/.test(recibo.codigo) && !/^40[0-2]$/.test(recibo.codigo) ? recibo.codigo : '199', DESCRICAO_RETORNO: comAmbiente(descricao, parametro.ambiente) });
		return { antes, guia: await umaGuia(codigoNota, codigoGuia), aceita: false, mensagem: `O Portal GNRE não aceitou a guia: ${descricao}` };
	}
	await gravar({ RECIBO_RETORNO: recibo.recibo, CODIGO_RETORNO: '400', DESCRICAO_RETORNO: comAmbiente(recibo.descricao || 'Lote recebido. Aguardando processamento', parametro.ambiente) });
	return { antes, guia: await umaGuia(codigoNota, codigoGuia), aceita: true, mensagem: 'Guia enviada ao Portal GNRE. O resultado sai em cerca de 30 segundos.' };
}

async function buscarResultado(codigoNota, g, { usuario, pdf = false }) {
	const [n] = await b.consultar(`SELECT nf.FILIAL filial, g.NUMERO_LOTE lote FROM ${PRI()}.gnre g JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = g.NOTA_FISCAL_ID WHERE g.ID = :id AND g.NOTA_FISCAL_ID = :nota`, { id: g.id, nota: num(codigoNota) });
	const parametro = await ambienteDaEmpresa(n.filial);
	const ambiente = ambienteDaGuia(g, parametro ? parametro.ambiente : 2);
	const ler = (t) => m.lerResultado(t, num(n.lote) || '');
	try {
		const certificado = await portal.certificadoDaEmpresa(n.filial);
		const resposta = await portal.chamar('RESULTADO', m.consulta({ ambiente, recibo: g.recibo, pdf }), { filial: n.filial, ambiente, usuario, certificado, ler });
		return { ...ler(resposta), ambiente };
	} catch (e) {
		if (e instanceof m.FalhaPortal) throw new ErroGnre(502, `O Portal GNRE não respondeu à consulta: ${e.message}`);
		if (e instanceof portal.ErroPortal) throw paraErro(e);
		console.error('[gnre] resposta da consulta:', e.message);
		throw new ErroGnre(502, 'O Portal GNRE devolveu uma resposta que não foi reconhecida. Tente consultar de novo.');
	}
}

/** Consulta o recibo e grava a situação, inclusive a rejeição com o motivo (o desktop só mostrava). { antes, guia, mudou, mensagem } */
async function consultar(codigoNota, codigoGuia, { usuario = null } = {}) {
	const antes = await umaGuia(codigoNota, codigoGuia);
	const motivo = r.motivoSemConsultar(antes);
	if (motivo) throw new ErroGnre(409, motivo);
	const resultado = await buscarResultado(codigoNota, antes, { usuario });
	const novo = r.retornoDaGuia(resultado);
	if (!novo) throw new ErroGnre(422, `O Portal GNRE não encontrou o resultado: ${[resultado.codigo, resultado.descricao].filter(Boolean).join(' - ')}`);
	if (novo.autorizada && !resultado.guia.xml) throw new ErroGnre(502, 'O portal autorizou a guia, mas a resposta veio incompleta. Consulte de novo.');
	// Só se o recibo ainda é o mesmo e o desktop não gravou a autorização nesse meio-tempo
	await b.executar(`UPDATE ${PRI()}.gnre SET CODIGO_RETORNO = :codigo, DESCRICAO_RETORNO = :descricao${novo.autorizada ? ', XML_RESPOSTA = :xml' : ''} WHERE ID = :id AND RECIBO_RETORNO = :recibo AND IFNULL(CODIGO_RETORNO, '') <> '402'`,
		{ codigo: novo.codigo, descricao: comAmbiente(novo.descricao, resultado.ambiente), xml: novo.autorizada ? resultado.guia.xml : '', id: antes.id, recibo: antes.recibo });
	const guia = await umaGuia(codigoNota, codigoGuia);
	const mensagem = { AUTORIZADA: 'Guia autorizada pelo Portal GNRE.', REJEITADA: 'O Portal GNRE rejeitou a guia. Veja o motivo, corrija e transmita de novo.' }[guia.situacao] || 'A guia ainda está em processamento no Portal GNRE.';
	return { antes, guia, mudou: guia.situacao !== antes.situacao || guia.descricao_retorno !== antes.descricao_retorno, mensagem };
}

/** PDF da guia, como o portal devolve. { nome, pdf } */
async function imprimir(codigoNota, codigoGuia, { usuario = null } = {}) {
	const g = await umaGuia(codigoNota, codigoGuia);
	const motivo = r.motivoSemImprimir(g);
	if (motivo) throw new ErroGnre(409, motivo);
	const resultado = await buscarResultado(codigoNota, g, { usuario, pdf: true });
	if (!resultado.pdf) throw new ErroGnre(502, `O Portal GNRE não devolveu o PDF desta guia${resultado.descricao ? ` (${resultado.descricao})` : ''}. Use a linha digitável ou tente de novo.`);
	return { nome: `GNRE-${num(codigoNota)}-${g.id}.pdf`, pdf: resultado.pdf };
}

module.exports = { transmitir, consultar, imprimir, dadosDaGuia, pendencias, xmlDaGuia, ambienteDaEmpresa };
