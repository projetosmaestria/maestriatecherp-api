const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const { consultar, pode, paraLatin1 } = require('./pedido_venda').interno;
const travas = require('./pedido_venda_travas');

/*
 * Endereço de entrega do orçamento, da OS e do pedido (cad_orca.*_CLI), como o desktop (CadOrcamentos.pas
 * btnEnderClieClick; docs/vendas_orcamento_comparacao/travas.md). O padrão é o endereço de entrega do cadastro do cliente
 * e, sem ele, o principal: vale no registro novo e ao trocar o cliente. Mudar o endereço exige a 017.32 no
 * orçamento e na OS em aberto e a 019.29 no pedido aprovado. Contrato fica de fora (endereço principal, sem alteração).
 *
 * No corpo da gravação: `entrega: { cep, endereco, numero, complemento, bairro, cidade, estado, codigo_ibge }`. Ausente =
 * o padrão (novo ou cliente trocado) ou o gravado; campo ausente dentro dele = o que já valia. O cálculo dos impostos
 * segue o cadastro do cliente; a nota faturada pelo pedido leva este endereço.
 */

// Campo do corpo → [coluna, tamanho, rótulo]
const CAMPOS = {
	cep: ['CEP_CLI', 9, 'CEP'], endereco: ['ENDERECO_CLI', 100, 'endereço'], numero: ['NUMERO_CLI', 60, 'número'],
	complemento: ['COMPLEMENTO_CLI', 255, 'complemento'], bairro: ['BAIRRO_CLI', 100, 'bairro'], cidade: ['CIDADE_CLI', 100, 'cidade'],
	estado: ['ESTADO_CLI', 2, 'UF'],
};
const PERM = {
	orcamento: { codigo: '017.32', nome: 'Alterar Endereço de Entrega', item: '017 - Orçamentos' },
	pedido: { codigo: '019.29', nome: 'Alterar Endereço de Entrega do Pedido', item: '019 - Pedidos' },
};
const pub = () => `${bancoEmpresa.prefixo()}_publico`;
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const digitos = (v) => texto(v).replace(/\D/g, '');
const cepFormatado = (v) => { const d = digitos(v); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : texto(v); };

/** Endereço normalizado (textos aparados, CEP 00000-000, UF maiúscula). */
function normalizar(e) {
	const r = {};
	for (const [campo, [, tamanho]] of Object.entries(CAMPOS)) r[campo] = texto(e && e[campo]).slice(0, tamanho);
	r.cep = cepFormatado(e && e.cep);
	r.estado = r.estado.toUpperCase();
	r.codigo_ibge = digitos(e && e.codigo_ibge);
	return r;
}
const iguais = (a, b) => Object.keys(CAMPOS).every((c) => texto(a[c]) === texto(b[c]));

/** Endereços do cadastro do cliente: { padrao: 'entrega'|'principal', principal, entrega (null sem ele) }; null sem o cliente. */
async function doCliente(cliente) {
	const [c] = Number(cliente) > 0 ? await consultar(`
		SELECT ENDERECO e, NUMERO n, COMPLEMENTO c, BAIRRO b, CIDADE m, ESTADO u, CEP cep, COD_CIDADE_IBGE ibge,
		       ENDERECO_E ee, NUMERO_E en, COMPLEMENTO_E ec, BAIRRO_E eb, CIDADE_E em, ESTADO_E eu, CEP_E ecep, COD_CIDADE_IBGE_ENT eibge
		  FROM ${pub()}.cad_clie WHERE CODIGO = :cliente`, { cliente: Number(cliente) }) : [];
	if (!c) return null;
	const principal = normalizar({ endereco: c.e, numero: c.n, complemento: c.c, bairro: c.b, cidade: c.m, estado: c.u, cep: c.cep, codigo_ibge: Number(c.ibge) || '' });
	const entrega = texto(c.ee)
		? normalizar({ endereco: c.ee, numero: c.en, complemento: c.ec, bairro: c.eb, cidade: c.em, estado: c.eu, cep: c.ecep, codigo_ibge: Number(c.eibge) || '' }) : null;
	return { padrao: entrega ? 'entrega' : 'principal', principal, entrega };
}

/** Colunas de cad_orca do endereço. TIPO_ENDERECO_CLI com os textos do desktop. */
function colunas(e, tipo) {
	const r = {};
	for (const [campo, [coluna]] of Object.entries(CAMPOS)) r[coluna] = paraLatin1(e[campo]);
	return { ...r, CODIGO_IBGE_CLI: e.codigo_ibge || '', ...(tipo ? { TIPO_ENDERECO_CLI: tipo } : {}) };
}

/** Código IBGE da cidade: pelo nome e UF; sem achar pelo nome, o informado, se for da mesma UF. '' quando não existe. */
async function codigoIbge({ cidade, estado, codigo_ibge: informado }) {
	const linhas = await consultar(`
		SELECT m.CODIGO_IBGE ibge, (m.NOME = :cidade) mesmo FROM ${pub()}.municipios m JOIN ${pub()}.estados e ON e.CODIGO = m.UF
		 WHERE e.SIGLA = :estado AND (m.NOME = :cidade OR m.CODIGO_IBGE = :informado) ORDER BY mesmo DESC LIMIT 1`,
	{ cidade: paraLatin1(cidade), estado, informado: informado || '-' });
	return linhas.length ? String(linhas[0].ibge) : '';
}

/**
 * Colunas do endereço a gravar ({} = nada muda). `gravado` = as colunas atuais de cad_orca (edição); `clienteMudou` = o
 * cliente do orçamento foi trocado. Falta de permissão e campos inválidos vão para `erros`.
 */
async function preparar(req, { informado, cliente, gravado = null, clienteMudou = false, aprovado = false }, erros) {
	const alterar = informado && typeof informado === 'object' && !Array.isArray(informado);
	const usarPadrao = !gravado || clienteMudou;
	if (!alterar && !usarPadrao) return {};
	const cad = await doCliente(cliente);
	const tipoDo = (e) => (cad && cad.entrega && iguais(e, cad.entrega) ? 'ENTREGA CLIENTE' : 'CLIENTE');
	const vazio = normalizar({});
	const base = usarPadrao ? (cad ? cad[cad.padrao] : vazio)
		: normalizar({ ...Object.fromEntries(Object.entries(CAMPOS).map(([c, [col]]) => [c, gravado[col]])), codigo_ibge: gravado.CODIGO_IBGE_CLI });
	const semMudanca = usarPadrao && cad ? colunas(base, tipoDo(base)) : {};
	if (!alterar) return semMudanca;

	const novo = normalizar({ ...base, ...Object.fromEntries(Object.keys(CAMPOS).filter((c) => informado[c] !== undefined).map((c) => [c, informado[c]])), codigo_ibge: informado.codigo_ibge });
	if (iguais(novo, base)) return semMudanca;
	const perm = aprovado ? PERM.pedido : PERM.orcamento;
	if (!(await pode(perm, req))) {
		erros.push(`Alterar o endereço de entrega ${aprovado ? 'do pedido' : 'do orçamento'} exige a permissão ${travas.caminho(perm)}.`);
		return {};
	}
	const faltam = ['endereco', 'bairro', 'cidade', 'estado'].filter((c) => !novo[c]).map((c) => CAMPOS[c][2]);
	if (faltam.length) erros.push(`Endereço de entrega: informe ${faltam.join(', ')}.`);
	if (digitos(novo.cep).length !== 8) erros.push('Endereço de entrega: informe o CEP com 8 números.');
	if (faltam.length) return {};
	// Exterior (EX) não tem município no cadastro
	novo.codigo_ibge = novo.estado === 'EX' ? '' : await codigoIbge(novo);
	if (!novo.codigo_ibge && novo.estado !== 'EX') erros.push(`Endereço de entrega: a cidade ${novo.cidade}/${novo.estado} não existe no cadastro de cidades. Confira o nome e a UF.`);
	return colunas(novo, tipoDo(novo));
}

/** GET /pedidos_venda/enderecos_cliente?cliente= — endereços do cadastro para o formulário (o padrão e o principal). */
async function enderecosCliente(req, res) {
	try {
		const permitido = (await Promise.all(['017.05', '017.06', '019.05'].map((codigo) => pode({ codigo }, req)))).some(Boolean);
		if (!permitido) return res.status(403).json({ message: 'Você não tem permissão para incluir nem alterar orçamentos e pedidos (017.05, 017.06 ou 019.05).' });
		const cliente = Number(helper.verificarDecodificarPk(req.query.cliente)) || 0;
		const recusa = await travas.carteira(req, cliente);
		if (recusa) return res.status(403).json({ message: recusa });
		const cad = await doCliente(cliente);
		if (!cad) return res.status(404).json({ message: 'Cliente não encontrado.' });
		res.json(cad);
	} catch (erro) {
		console.error('Endereços do cliente no orçamento:', erro);
		res.status(500).json({ message: 'Não foi possível buscar os endereços do cliente agora.' });
	}
}

module.exports = { CAMPOS, PERM, normalizar, doCliente, preparar, enderecosCliente };
