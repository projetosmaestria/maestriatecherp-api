const { QueryTypes } = require('sequelize');
const Op = require('sequelize').Op;
const Servico = require('../../models/compra/servico');
const Marca = require('../../models/compra/marca');
const helper = require('../../utils/helper.util');
const db_publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Cadastro de serviços (publico.cad_serv, tabela do SAX desktop — _Shared/CadServicos.pas e Servicos.pas).
 *
 *   list / details           listagem e leitura antigas (usadas pela venda: pages/sales_modules/helper_form_sale.js)
 *   buscar(params)           busca do modal compartilhado (helpers/buscas/servico.js): texto, total certo, ordem
 *   padroesCadastro()        grupos (e marca/modelo quando a empresa é SISTEMA = 'O') para o mini-cadastro
 *   incluir / alterar / excluir   gravação pelo cadastro de serviços (services/vendas/servico_cadastro), com o erro no
 *                                 formato ErroServico (tipo para o status HTTP) que a venda e as compras já tratam
 *
 * Regras do desktop (CadServicos.pas, linhas 270 a 365): APLICACAO (a descrição) e GRUPO obrigatórios; com
 * ZCAD_EMPRSISTEMA = 'O' (empresas.SISTEMA) também modelo e marca. Exclusão (Servicos.pas, linhas 196 a 251): recusada
 * se o serviço tem movimento em mvto_servicos, ser_comp ou ser_orca; a web confere também as demais tabelas de uso
 * (ver servico_cadastro/consulta.js). O desktop grava a descrição em maiúsculas; a web mantém como o usuário digitou.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_publico.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

class ErroServico extends Error {
	constructor(tipo, message, detalhes = {}) {
		super(message);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);

/* ---------- Listagem e leitura antigas (venda) ---------- */

module.exports.list = async function (params) {
	const where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({
			[Op.or]: {
				codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` },
				aplicacao: { [Op.like]: `%${params.texto}%` },
			},
		});
	}
	return Servico.findAll(helper.criaCondicaoLista(params, where));
};

module.exports.details = async function (params) {
	const servico = await Servico.findOne({ where: { codigo: params.codigo } });
	if (servico != null) servico.marca = await Marca.findOne({ where: { codigo: servico.marca_id } });
	return servico;
};

/* ---------- Busca do modal compartilhado ---------- */

const SQL_REGISTRO = () => `
	SELECT s.CODIGO AS codigo, TRIM(s.APLICACAO) AS descricao, s.GRUPO AS grupo_codigo, TRIM(g.NOME) AS grupo, s.ATIVO AS ativo,
	       NULLIF(TRIM(s.OUTRO_COD), '') AS outro_codigo, s.MARCA AS marca_codigo, s.MODELO AS modelo_codigo, s.TIPO_SERV AS tipo_servico,
	       s.VALOR AS valor, s.GARANTIA AS garantia, DATE_FORMAT(s.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro
	  FROM ${P()}_publico.cad_serv s
	  LEFT JOIN ${P()}_publico.cad_sgru g ON g.CODIGO = s.GRUPO AND s.GRUPO > 0`;

const formatar = (l) => ({ ...l, codigo: Number(l.codigo), grupo_codigo: Number(l.grupo_codigo) || 0, valor: Number(l.valor) || 0, ativo: l.ativo === 'N' ? 'N' : 'S' });

/**
 * GET /servico/busca?texto=&ativo=S|N|todos&ordem=recentes|alfabetica&offset=&limit= — { total, data }.
 * Texto: descrição, outro código e grupo; número: também o código. Padrão: só ativos.
 */
module.exports.buscar = async function (params = {}) {
	const filtros = ['1 = 1'];
	const valores = {};
	const ativo = String(params.ativo || 'S').toUpperCase();
	if (ativo === 'S' || ativo === 'N') { filtros.push("COALESCE(s.ATIVO, 'S') = :ativo"); valores.ativo = ativo; }
	const texto = String(params.texto || '').trim();
	if (texto) {
		valores.texto = `%${texto}%`;
		const porCodigo = /^\d+$/.test(texto) ? ' OR s.CODIGO = :codigoTexto' : '';
		if (porCodigo) valores.codigoTexto = Number(texto);
		filtros.push(`(s.APLICACAO LIKE :texto OR s.OUTRO_COD LIKE :texto OR g.NOME LIKE :texto${porCodigo})`);
	}
	const codigos = String(params.codigos || '').split(',').map(inteiro).filter(Boolean).slice(0, 200);
	if (codigos.length) { filtros.push('s.CODIGO IN (:codigos)'); valores.codigos = codigos; }
	const offset = Math.max(parseInt(params.offset, 10) || 0, 0);
	const limit = Math.min(Math.max(parseInt(params.limit, 10) || 20, 1), 100);
	// ordem: 'recentes' | 'alfabetica' ou o JSON do modal de busca ([{ campo: 'codigo'|'descricao', ordem }])
	let pedida = String(params.ordem || '');
	if (pedida.startsWith('[')) {
		try { const [o] = JSON.parse(pedida); pedida = o && o.campo === 'descricao' ? 'alfabetica' : (o && o.campo === 'codigo' ? 'recentes' : ''); } catch (e) { pedida = ''; }
	}
	const ordem = pedida === 'alfabetica' || (texto && pedida !== 'recentes') ? 's.APLICACAO, s.CODIGO' : 's.CODIGO DESC';
	const onde = filtros.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) AS total FROM ${P()}_publico.cad_serv s LEFT JOIN ${P()}_publico.cad_sgru g ON g.CODIGO = s.GRUPO AND s.GRUPO > 0 WHERE ${onde}`, valores);
	const linhas = await consultar(`${SQL_REGISTRO()} WHERE ${onde} ORDER BY ${ordem} LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });
	return { total: Number(total), data: linhas.map(formatar) };
};

/** Serviço pelo código (formato da busca) ou null. */
async function ler(codigo, transaction) {
	const [l] = codigo ? await consultar(`${SQL_REGISTRO()} WHERE s.CODIGO = :codigo`, { codigo }, transaction) : [];
	return l ? formatar(l) : null;
}
module.exports.ler = ler;

/* ---------- Cadastro ---------- */

/** Empresa com SISTEMA = 'O' (oficina) exige modelo e marca no serviço (ZCAD_EMPRSISTEMA no desktop). */
async function exigeModeloMarca() {
	const linhas = await consultar(`SELECT COUNT(*) n FROM ${P()}_principal.empresas WHERE SISTEMA = 'O' AND COALESCE(ATIVO, 'S') <> 'N'`).catch(() => [{ n: 0 }]);
	return Number(linhas[0] && linhas[0].n) > 0;
}

/** GET /servico/cadastro_padroes — listas do mini-cadastro (grupos; marcas e modelos só quando exigidos). */
module.exports.padroesCadastro = async function () {
	const exige = await exigeModeloMarca();
	const [grupos, marcas, modelos] = await Promise.all([
		consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${P()}_publico.cad_sgru WHERE TRIM(NOME) <> '' ORDER BY NOME`),
		exige ? consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${P()}_publico.cad_marc ORDER BY DESCRICAO`).catch(() => []) : [],
		exige ? consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${P()}_publico.cad_mode ORDER BY DESCRICAO`).catch(() => []) : [],
	]);
	return { exige_modelo_marca: exige, grupos, marcas, modelos };
};

const ROTULOS = {
	descricao: 'Descrição (aplicação)', grupo: 'Grupo', marca: 'Marca', modelo: 'Modelo', valor: 'Valor', garantia: 'Garantia (meses)',
	ativo: 'Ativo', outro_codigo: 'Outro código',
};

/** Texto do log (rótulos da tela). */
function paraLog(s) {
	if (!s) return null;
	return {
		descricao: s.descricao || '', grupo: s.grupo ? `${s.grupo_codigo} - ${s.grupo}` : (s.grupo_codigo ? String(s.grupo_codigo) : ''),
		marca: Number(s.marca_codigo) ? String(s.marca_codigo) : '', modelo: Number(s.modelo_codigo) ? String(s.modelo_codigo) : '',
		valor: Number(s.valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), garantia: String(Number(s.garantia) || 0),
		ativo: s.ativo === 'N' ? 'Não' : 'Sim', outro_codigo: s.outro_codigo || '',
	};
}

/* ---------- Gravação: pelo cadastro de serviços (services/vendas/servico_cadastro), uma regra só ---------- */

const cadastro = () => require('../vendas/servico_cadastro');
const TIPO_DO_STATUS = { 404: 'nao_encontrado', 409: 'em_uso' };

/** Converte o erro do cadastro (ErroBaixa com status) no ErroServico que a venda e as compras tratam. */
async function comoErroServico(rotina) {
	try {
		return await rotina();
	} catch (e) {
		if (e && e.status && e.status < 500) {
			const erros = Array.isArray(e.detalhes) ? e.detalhes : [];
			throw new ErroServico(TIPO_DO_STATUS[e.status] || 'invalido', erros.length > 1 ? 'Revise o serviço.' : e.message, { erros: erros.length > 1 ? erros : [] });
		}
		throw e;
	}
}

/** Inclui o serviço (corpo do mini-cadastro: descricao, grupo, marca, modelo, valor, garantia, ativo, outro_codigo). */
module.exports.incluir = (corpo) => comoErroServico(async () => {
	const { depois } = await cadastro().gravar(0, corpo || {});
	return ler(depois.codigo);
});

/** Altera o serviço (campos ausentes ficam como estão). Devolve { antes, depois } no formato da busca. */
module.exports.alterar = (id, corpo) => comoErroServico(async () => {
	const codigo = inteiro(helper.verificarDecodificarPk(id));
	const antes = await ler(codigo);
	if (!antes) throw new ErroServico('nao_encontrado', 'Serviço não encontrado.');
	await cadastro().gravar(codigo, corpo || {});
	return { antes, depois: await ler(codigo) };
});

/** Exclui um ou vários (códigos separados por vírgula), tudo ou nada; com movimento responde 409. */
module.exports.excluir = (ids) => comoErroServico(async () => {
	const codigos = [...new Set(String(ids || '').split(',').map((v) => inteiro(helper.verificarDecodificarPk(v))).filter(Boolean))];
	if (!codigos.length) throw new ErroServico('invalido', 'Informe o serviço a excluir.');
	const servicos = [];
	for (const c of codigos) {
		const sv = await ler(c);
		if (!sv) throw new ErroServico('nao_encontrado', `Serviço ${c} não encontrado.`);
		servicos.push(sv);
	}
	await cadastro().excluir(codigos);
	return servicos;
});

module.exports.ErroServico = ErroServico;
module.exports.paraLog = paraLog;
module.exports.ROTULOS = ROTULOS;
