const { PRI, PUB, consultar, executar, num, texto, maiuscula } = require('../xml_nota/banco');
const documentos = require('../../../utils/documentos');
const helper = require('../../../utils/helper.util');
const bancoEmpresa = require('../../../utils/banco_empresa');
const nucleoSaida = require('../../vendas/nota_saida_nucleo');
const { lerTransacao, fornecedoresDoDocumento, conferirDestinatario } = require('../xml_nota/conferencia');
const { xmlAscii } = require('../xml_nota/gravacao');
const { lerNota, ErroXml } = require('./leitura');
const { notaLancada, mensagemLancada, problemaDaTransacao } = require('./conferencia');
const tributos = require('./tributos');

/*
 * Nota de entrada com a NFS-e do prestador (POST /faturamentos com importacao_nfse: { xml, confirmar_destinatario }): a
 * API lê o XML de novo, confere prestador, tomador, repetição e total, e completa o número e a emissão. O serviço com
 * `tributos_xml` leva os impostos do XML; com `tributos`, os digitados na tela (033.19).
 */

const { r2, reais } = tributos;
const COLUNA_CODIGO_MUNICIPIO = 10; // cad_nf.CODIGO_SERVICO_MUNICIPIO

/** O total dos serviços tem de ser o do XML ('' = é). Pura. */
function problemaDoTotal(nota, servicos) {
	const soma = r2(servicos.reduce((t, s) => t + r2(num(s && s.quantidade) * num(s && s.valor_unitario)) - r2(num(s && s.desconto)), 0));
	return Math.abs(soma - nota.valores.bruto) < 0.01 ? '' : `Os serviços da nota somam ${reais(soma)}, e a NFS-e é de ${reais(nota.valores.bruto)}.`;
}

/**
 * Lê e confere a NFS-e do corpo e completa o corpo. null = nota sem NFS-e.
 * Devolve { importacao: { nota, xml, fornecedores, filial }, erros, avisos, doXml: Set com o número dos serviços com impostos do XML }.
 */
async function preparar(corpo) {
	const i = corpo.importacao_nfse;
	if (!i || typeof i !== 'object' || !i.xml) return null;
	const erros = [];
	const nota = lerNota(i.xml);
	const filial = num(corpo.filial);
	const servicos = Array.isArray(corpo.servicos) ? corpo.servicos.filter((s) => s && typeof s === 'object') : [];
	const [transacao, [empresa], fornecedores] = await Promise.all([
		lerTransacao(corpo.transacao, filial), consultar(`SELECT CNPJ, TRIM(NOME_REDUZ) NOME FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial }), fornecedoresDoDocumento(nota.emitente.documento),
	]);
	const lancada = await notaLancada(nota, filial, fornecedores);
	if (lancada && lancada.certa) throw Object.assign(new ErroXml(mensagemLancada(lancada.nota), 409), { lancada: lancada.nota });

	const problema = transacao ? problemaDaTransacao(transacao) : '';
	if (problema) erros.push(problema);
	if (corpo.importacao_xml) erros.push('Importe um XML por nota: a NF-e ou a NFS-e.');
	if (Array.isArray(corpo.itens) && corpo.itens.length) erros.push('A NFS-e só tem serviços: lance os produtos em outra nota.');
	if (num(corpo.numero_nf) && num(corpo.numero_nf) !== nota.numero) erros.push(`O número da nota no XML é ${nota.numero}.`);
	if (corpo.data_emissao && String(corpo.data_emissao).slice(0, 10) !== nota.emissao) erros.push('A data de emissão é diferente da do XML.');
	Object.assign(corpo, { numero_nf: nota.numero, data_emissao: nota.emissao });
	if (maiuscula(corpo.cli_for || 'F') !== 'F' || !fornecedores.some((f) => f.codigo === num(helper.verificarDecodificarPk(corpo.codigo_cli_for)))) {
		erros.push(`O fornecedor da nota não é o prestador do XML (${nota.emitente.razao_social}, ${documentos.formatar(nota.emitente.documento)}).`);
	}
	const outro = conferirDestinatario(nota, empresa && empresa.CNPJ, texto(empresa && empresa.NOME) || 'a empresa escolhida');
	if (outro && i.confirmar_destinatario !== true) erros.push(`${outro} Confirme o tomador para continuar.`);
	const total = servicos.length ? problemaDoTotal(nota, servicos) : '';
	if (total) erros.push(total);

	const doXml = new Set();
	const avisos = [];
	if (servicos.some((s) => s.tributos_xml === true)) {
		const r = await tributos.aceitos(nota, transacao);
		avisos.push(...r.avisos);
		corpo.servicos.forEach((s, n) => {
			if (!s || s.tributos_xml !== true) return;
			s.tributos = r.tributos;
			doXml.add(n + 1);
		});
	}
	return { importacao: { nota, xml: i.xml, fornecedores, filial }, erros, avisos, doXml };
}

/** Confere de novo se a NFS-e já entrou, com a série travada: duas pessoas podem importar o mesmo arquivo. */
async function repetida({ nota, filial, fornecedores }, transaction) {
	const r = await notaLancada(nota, filial, fornecedores, transaction);
	return r && r.certa ? r.nota : null;
}

/** Número, chave ou código de verificação, códigos do serviço e o XML guardado com a nota. */
async function gravarDocumento({ nota, xml }, codigo, transaction) {
	const s = nota.servico;
	const um = async (sql, dados) => { const [l] = await consultar(sql, dados, transaction).catch(() => []); return num(l && l.C); };
	const lista = s.item ? await um(`SELECT CODIGO C FROM ${PUB()}.lista_servicos WHERE CODIGO_SERVICO IN (:itens) ORDER BY CODIGO LIMIT 1`, { itens: [s.item, s.item.replace(/^0/, '')] }) : 0;
	const nbs = s.nbs ? await um(`SELECT ID C FROM ${PUB()}.lista_servicos_nbs WHERE REPLACE(CODIGO_SERVICO_NBS, '.', '') = :nbs ORDER BY ID LIMIT 1`, { nbs: s.nbs }) : 0;
	const tributacao = s.codigo ? await um(`SELECT ID C FROM ${PRI()}.tributacao_municipio WHERE REPLACE(CODIGO_TRIBUTACAO_MUNICIPIO, '.', '') = :codigo ORDER BY ID LIMIT 1`, { codigo: s.codigo }) : 0;
	// SITUACAO_NFSE continua 'N': 'A' é a nota que a própria empresa emitiu, e abriria o cancelamento pelo SysNF
	await nucleoSaida.colunas.atualizar(transaction, () => `${bancoEmpresa.prefixo()}_principal`, 'cad_nf', {
		NUMERO_NFSE: nota.numero, COD_VERIFICACAO_NFSE: (nota.chave || nota.codigo_verificacao).slice(0, 150),
		...(lista ? { ITEM_SERVICO: lista } : {}), ...(nbs ? { ITEM_SERVICO_NBS: nbs } : {}), ...(tributacao ? { TRIBUTACAO_MUNICIPIO_ID: tributacao } : {}),
		...(s.municipio && s.municipio.length <= COLUNA_CODIGO_MUNICIPIO ? { CODIGO_SERVICO_MUNICIPIO: s.municipio } : {}),
	}, { CODIGO: codigo });
	await executar(`INSERT INTO ${PRI()}.xml_fatur (FATUR, XML_NFSE) VALUES (:codigo, :xml) ON DUPLICATE KEY UPDATE XML_NFSE = VALUES(XML_NFSE)`, { codigo, xml: xmlAscii(xml) }, transaction);
}

/** O total gravado contra o líquido do XML ('' = fecha). Pura. */
function avisoDoTotal(nota, total) {
	const esperado = r2(nota.valores.liquido + nota.valores.desconto_condicionado);
	return Math.abs(r2(total) - esperado) < 0.01 ? '' : `O total da nota ficou em ${reais(total)} e o valor líquido da NFS-e é ${reais(esperado)}.`;
}

module.exports = { preparar, repetida, gravarDocumento, mensagemLancada, ErroXml, problemaDoTotal, avisoDoTotal };
