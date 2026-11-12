const { int } = require('./regras/produto');

/*
 * Contexto do documento: empresa emitente e destinatário (cliente ou fornecedor), com os atributos que as regras fiscais usam.
 * Conversão de TEmpresa / TCliente / TFornecedor (só os campos usados pelo cálculo; sax/_Shared/entidade/*.pas) e da escolha do
 * destinatário em TImpostosPedido.calcular (sax/_Shared/objetos/uImpostosPedido.pas:167). SOMENTE LEITURA.
 *
 * Mensagens de erro iguais às do Delphi (inclusive a concordância "não encontrada"), para a tela não mudar.
 */

class ErroImposto extends Error {
	constructor(mensagem, status = 422) { super(mensagem); this.name = 'ErroImposto'; this.status = status; }
}

const texto = (v) => (v === null || v === undefined ? '' : String(v));
const primeiro = (v) => (texto(v) === '' ? '' : texto(v)[0]);
const apenasDocumento = (d) => texto(d).trim().replace(/[./-]/g, '');

/** Empresa (filial) emitente: principal.empresas. */
async function carregarEmpresa(db, filial) {
	const [e] = await db.consultar(
		`SELECT FILIAL, ESTADO, REGIME_TRIBUT, REGIME_TRIBUT_SERVICO, ATIV_EMPR, SUFRAMA, TIPO_DESC_TRIBUT FROM ${db.principal}.empresas WHERE FILIAL = :filial`,
		{ filial: int(filial) });
	if (!e) return null;
	return {
		codigo: int(e.FILIAL), estado: texto(e.ESTADO), regimeTributario: texto(e.REGIME_TRIBUT), regimeTributarioServico: texto(e.REGIME_TRIBUT_SERVICO),
		atividade: primeiro(e.ATIV_EMPR), suframa: texto(e.SUFRAMA), tipoDescontoTributos: texto(e.TIPO_DESC_TRIBUT),
	};
}

/** Cliente: publico.cad_clie. Por código, ou pelo CPF/CNPJ (sem pontuação). */
async function carregarCliente(db, { id, cpfCnpj }) {
	let codigo = int(id);
	if (!codigo && cpfCnpj) {
		const [c] = await db.consultar(
			`SELECT CODIGO FROM ${db.publico}.cad_clie WHERE REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', '') = :doc LIMIT 1`, { doc: apenasDocumento(cpfCnpj) });
		codigo = c ? int(c.CODIGO) : 0;
	}
	if (!codigo) return null;
	const [c] = await db.consultar(
		`SELECT CODIGO, SUFRAMA, ATIV_EMPR, CONSUMIDOR_FINAL, CONTRIB, REGIME_TRIBUT, ESTADO, COD_CIDADE_IBGE FROM ${db.publico}.cad_clie WHERE CODIGO = :codigo`, { codigo });
	if (!c) return null;
	return {
		tipo: 'C', codigo: int(c.CODIGO), estado: texto(c.ESTADO), codigoIBGECidade: int(c.COD_CIDADE_IBGE), consumidorFinal: c.CONSUMIDOR_FINAL === 'S',
		suframa: texto(c.SUFRAMA), regimeTributario: texto(c.REGIME_TRIBUT), atividade: primeiro(c.ATIV_EMPR), contribuinte: primeiro(c.CONTRIB),
	};
}

/** Fornecedor: publico.cad_forn (consumidor final = PARA_CONSUMO). */
async function carregarFornecedor(db, { id, cpfCnpj }) {
	let codigo = int(id);
	if (!codigo && cpfCnpj) {
		const [f] = await db.consultar(
			`SELECT CODIGO FROM ${db.publico}.cad_forn WHERE REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '-', ''), '/', '') = :doc LIMIT 1`, { doc: apenasDocumento(cpfCnpj) });
		codigo = f ? int(f.CODIGO) : 0;
	}
	if (!codigo) return null;
	const [f] = await db.consultar(
		`SELECT CODIGO, SUFRAMA, ATIV_EMPR, PARA_CONSUMO, CONTRIB, REGIME_TRIBUT, ESTADO, COD_CIDADE_IBGE FROM ${db.publico}.cad_forn WHERE CODIGO = :codigo`, { codigo });
	if (!f) return null;
	return {
		tipo: 'F', codigo: int(f.CODIGO), estado: texto(f.ESTADO), codigoIBGECidade: int(f.COD_CIDADE_IBGE), consumidorFinal: f.PARA_CONSUMO === 'S',
		suframa: texto(f.SUFRAMA), regimeTributario: texto(f.REGIME_TRIBUT), atividade: primeiro(f.ATIV_EMPR), contribuinte: primeiro(f.CONTRIB),
	};
}

/**
 * Escolhe e carrega empresa e destinatário como o Delphi: cliente por código, senão por CPF/CNPJ, senão fornecedor por código, senão por CNPJ.
 * @param {object} db
 * @param {{filial_id, cliente_id, cliente_cpfcnpj, fornecedor_id, fornecedor_cpfcnpj}} entrada
 * @returns {Promise<{empresa, destinatario}>}
 */
async function carregarContexto(db, entrada) {
	const empresa = await carregarEmpresa(db, entrada.filial_id);
	if (!empresa || empresa.codigo === 0) throw new ErroImposto('Empresa/Filial informada não encontrada');

	let destinatario;
	if (int(entrada.cliente_id) > 0 || texto(entrada.cliente_cpfcnpj) !== '') {
		destinatario = await carregarCliente(db, { id: entrada.cliente_id, cpfCnpj: entrada.cliente_cpfcnpj });
		if (!destinatario) throw new ErroImposto('Cliente informado não encontrada');
	} else {
		destinatario = await carregarFornecedor(db, { id: entrada.fornecedor_id, cpfCnpj: entrada.fornecedor_cpfcnpj });
		if (!destinatario) throw new ErroImposto('Fornecedor informado não encontrada');
	}
	return { empresa, destinatario };
}

module.exports = { carregarContexto, carregarEmpresa, carregarCliente, carregarFornecedor, ErroImposto };
