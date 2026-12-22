const { QueryTypes } = require('sequelize');
const principal = require('../../../databases/sq_principal');
const tags = require('./tags');

/*
 * Valores reais das tags de cada documento, na ordem das listas do SAX desktop (ver tags.js).
 */

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const t = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const numero = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const iso = (v) => (v instanceof Date ? v.toISOString() : String(v || '')).slice(0, 10);
const dataBr = (v) => (/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(iso(v)) ? iso(v).split('-').reverse().join('/') : '');
function dataExtenso(v) {
	if (!dataBr(v)) return '';
	const [ano, mes, dia] = iso(v).split('-');
	return `${Number(dia)} de ${MESES[Number(mes) - 1]} de ${ano}`;
}

/** Logradouro com número e complemento, como o desktop monta ("Rua X, 10 - Sala 2"). */
function logradouro({ endereco, numero: num, complemento }) {
	const extra = t(complemento).replace(/^[-\s]+/, '');
	return [t(endereco), t(num) ? `, ${t(num)}` : '', extra ? ` - ${extra}` : ''].join('');
}

/** { código: valor } a partir do primeiro código e da lista de valores, na ordem das tags. */
const emOrdem = (inicio, lista) => Object.fromEntries(tags.pares(inicio, lista.map((v) => [v])).map(([codigo, valor]) => [codigo, t(valor)]));

/** Dados da empresa usados nas tags ({} quando ela não existe). */
async function empresa(filial) {
	const [e] = await principal.query(`SELECT RAZAO_SOCIAL razao, NOME_FANTASIA fantasia, CNPJ cnpj, INSCRICAO ie, ENDERECO endereco, NUMERO numero, COMPLEMENTO complemento,
		BAIRRO bairro, CEP cep, CIDADE cidade, ESTADO uf, TELEFONE telefone, FAX fax, EMAIL email FROM empresas WHERE FILIAL = :filial LIMIT 1`,
	{ replacements: { filial }, type: QueryTypes.SELECT });
	return e ? { ...e, endereco: logradouro(e) } : {};
}
const daEmpresa = (e, campos) => campos.map((c) => e[c]);

/** Declaração: cliente e empresa como vêm da nota (faturamento_documentos.js) e a data de emissão. */
function declaracao({ cliente = {}, empresa: e = {}, dataEmissao = null } = {}) {
	const extenso = dataExtenso(dataEmissao);
	return {
		...emOrdem('A0', [Number(cliente.codigo) || '', cliente.nome, cliente.apelido, logradouro(cliente), cliente.bairro, cliente.cep, cliente.cidade, cliente.estado,
			cliente.cpf, cliente.rg, cliente.telefone_com, cliente.telefone_res, cliente.celular, cliente.email]),
		...emOrdem('B4', [e.razao_social, e.nome_fantasia, logradouro(e), e.bairro, e.cep, e.cidade, e.estado, e.telefone, e.fax, e.email]),
		...emOrdem('C4', [dataBr(dataEmissao), extenso && `${extenso}.`]),
	};
}

const daPessoa = (p = {}) => [p.nome, p.documento, p.rg_ie, p.endereco, p.bairro, p.cidade, p.uf, p.cep];

/** Recibo avulso com os dados da tela Emissão de recibo e a empresa escolhida. */
function recibo(d, e) {
	return {
		...emOrdem('A0', [numero(d.valor), d.extenso, d.referente]),
		...emOrdem('A3', daPessoa(d.pagador)),
		...emOrdem('B1', daPessoa(d.recebedor)),
		...emOrdem('C0', daEmpresa(e, ['razao', 'fantasia', 'cnpj', 'ie', 'endereco', 'bairro', 'cidade', 'uf', 'cep', 'telefone', 'fax', 'email'])),
		...emOrdem('D2', [d.data, d.data_extenso]),
	};
}

const valorOuVazio = (v) => (Number(v) ? numero(v) : '');

/** Holerite (services/financeiro/holerite), funcionário, empresa e logomarca: { valores, itens } (itens: linhas repetidas). */
function holerite(h, { funcionario: f = {}, empresa: e = {}, logo = '' } = {}) {
	const itens = (h.itens || []).map((i, n) => [String(i.item || n + 1), String(i.evento), i.descricao, i.referencia, valorOuVazio(i.vencimento), valorOuVazio(i.desconto)]);
	return {
		itens: itens.map(tags.valoresItem),
		valores: {
			...emOrdem('A0', [h.funcionario, f.nome || h.funcionario_nome, f.apelido, logradouro(f), f.bairro, f.cep, f.cidade, f.estado, f.telefone, f.celular, f.email]),
			CD: dataBr(f.data_ativacao),
			...tags.valoresItensFixos(itens),
			...emOrdem('H7', [h.numero, dataBr(h.data_cadastro), h.competencia, numero(h.salario_base), numero(h.fgts), numero(h.fgts_mes), numero(h.inss), numero(h.base_irrf),
				h.faixa_irrf || '', numero(h.total_vencimentos), numero(h.total_descontos), numero(h.liquido)]),
			...emOrdem('I9', daEmpresa(e, ['razao', 'fantasia', 'endereco', 'bairro', 'cep', 'cidade', 'uf', 'cnpj', 'ie', 'telefone', 'fax', 'email'])),
			K1: logo,
			K2: '',
		},
	};
}

module.exports = { empresa, declaracao, recibo, holerite, dataBr, dataExtenso, logradouro };
