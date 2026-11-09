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
 *   incluir / alterar / excluir   gravação com as regras do desktop (ErroServico com o tipo para o status HTTP)
 *
 * Regras do desktop (CadServicos.pas, linhas 270 a 365): APLICACAO (a descrição) e GRUPO obrigatórios; com
 * ZCAD_EMPRSISTEMA = 'O' (empresas.SISTEMA) também modelo e marca. Exclusão (Servicos.pas, linhas 196 a 251): recusada
 * se o serviço tem movimento em mvto_servicos, ser_comp ou ser_orca; a web confere também ser_cota, for_serv e as
 * solicitações de serviço. O desktop grava a descrição em maiúsculas; a web mantém como o usuário digitou.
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

// Tabela do desktop em latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const pad2 = (n) => String(n).padStart(2, '0');
function hoje() {
	const d = new Date();
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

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
	descricao: 'Descrição (aplicação)', grupo: 'Grupo', marca: 'Marca', modelo: 'Modelo', valor: 'Valor', garantia: 'Garantia (dias)',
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

/**
 * Valida o corpo { descricao (ou aplicacao), grupo, marca, modelo, valor, garantia, ativo, outro_codigo }.
 * `atual` = serviço gravado (alteração): campo ausente no corpo mantém o valor dele.
 */
async function validar(corpo, atual = null) {
	const b = corpo || {};
	const erros = [];
	const tem = (k) => Object.prototype.hasOwnProperty.call(b, k);
	const descricao = paraLatin1(tem('descricao') ? b.descricao : (tem('aplicacao') ? b.aplicacao : (atual ? atual.descricao : ''))).replace(/\s+/g, ' ').trim();
	const grupo = tem('grupo') ? inteiro(b.grupo) : (atual ? atual.grupo_codigo : 0);
	const marca = tem('marca') ? inteiro(b.marca) : (atual ? Number(atual.marca_codigo) || 0 : 0);
	const modelo = tem('modelo') ? inteiro(b.modelo) : (atual ? Number(atual.modelo_codigo) || 0 : 0);
	const valor = tem('valor') ? Number(String(b.valor).replace(',', '.')) : (atual ? atual.valor : 0);
	const garantia = tem('garantia') ? Number(b.garantia) : (atual ? Number(atual.garantia) || 0 : 0);
	const ativo = tem('ativo') ? (String(b.ativo).toUpperCase() === 'N' ? 'N' : 'S') : (atual ? atual.ativo : 'S');
	const outro = paraLatin1(tem('outro_codigo') ? b.outro_codigo : (atual ? atual.outro_codigo || '' : '')).trim();

	if (!descricao) erros.push('Informe a descrição do serviço.');
	else if (descricao.length > 255) erros.push('Descrição: até 255 caracteres.');
	if (!grupo) erros.push('Escolha o grupo do serviço.');
	if (!Number.isFinite(valor) || valor < 0 || valor > 99999999) erros.push('Valor: informe um valor igual ou maior que zero.');
	if (!Number.isInteger(garantia) || garantia < 0 || garantia > 99999) erros.push('Garantia: informe os dias (número inteiro).');
	if (outro.length > 20) erros.push('Outro código: até 20 caracteres.');
	const checagens = [];
	if (grupo) checagens.push(consultar(`SELECT CODIGO FROM ${P()}_publico.cad_sgru WHERE CODIGO = :grupo`, { grupo }).then((r) => { if (!r.length) erros.push(`Grupo ${grupo} não encontrado.`); }));
	if (await exigeModeloMarca()) {
		if (!modelo) erros.push('Escolha o modelo (obrigatório nesta empresa).');
		if (!marca) erros.push('Escolha a marca (obrigatória nesta empresa).');
	}
	if (marca) checagens.push(consultar(`SELECT CODIGO FROM ${P()}_publico.cad_marc WHERE CODIGO = :marca`, { marca }).then((r) => { if (!r.length) erros.push(`Marca ${marca} não encontrada.`); }).catch(() => {}));
	if (modelo) checagens.push(consultar(`SELECT CODIGO FROM ${P()}_publico.cad_mode WHERE CODIGO = :modelo`, { modelo }).then((r) => { if (!r.length) erros.push(`Modelo ${modelo} não encontrado.`); }).catch(() => {}));
	// Mesma descrição (sem diferenciar maiúsculas de minúsculas): aponta o serviço existente
	if (descricao) {
		checagens.push(consultar(`SELECT CODIGO codigo, TRIM(APLICACAO) descricao FROM ${P()}_publico.cad_serv
			WHERE LOWER(TRIM(APLICACAO)) = LOWER(:descricao) AND CODIGO <> :atual LIMIT 1`, { descricao, atual: atual ? atual.codigo : 0 })
			.then((r) => { if (r.length) erros.push(`Já existe o serviço ${r[0].codigo} - ${r[0].descricao} com esta descrição.`); }));
	}
	await Promise.all(checagens);
	return { erros, dados: { descricao, grupo, marca, modelo, valor: Math.round((Number(valor) || 0) * 100) / 100, garantia: Number(garantia) || 0, ativo, outro } };
}

/** Inclui o serviço (como o desktop: CUSTO_MEDIO/ULT_CUSTO zerados, TIPO_SERV 0). Devolve o serviço gravado. */
module.exports.incluir = async function (corpo, transaction) {
	const { erros, dados } = await validar(corpo);
	if (erros.length) throw new ErroServico('invalido', 'Revise o serviço.', { erros });
	const [id] = await db_publico.query(`INSERT INTO ${P()}_publico.cad_serv
		(GRUPO, MARCA, MODELO, TIPO_SERV, VALOR, CUSTO_MEDIO, ULT_CUSTO, DATA_CADASTRO, APLICACAO, GARANTIA, ATIVO, OUTRO_COD, CODIGO_ITEM_DOCUMENTO_FISCAL)
		VALUES (:grupo, :marca, :modelo, 0, :valor, 0, 0, :data, :descricao, :garantia, :ativo, :outro, '0000')`,
	{ replacements: { ...dados, data: hoje() }, transaction, type: QueryTypes.INSERT });
	return ler(Number(id), transaction);
};

/** Altera o serviço (campos ausentes ficam como estão). Devolve { antes, depois }. */
module.exports.alterar = async function (id, corpo) {
	const codigo = inteiro(helper.verificarDecodificarPk(id));
	const antes = await ler(codigo);
	if (!antes) throw new ErroServico('nao_encontrado', 'Serviço não encontrado.');
	const { erros, dados } = await validar(corpo, antes);
	if (erros.length) throw new ErroServico('invalido', 'Revise o serviço.', { erros });
	await db_publico.query(`UPDATE ${P()}_publico.cad_serv SET GRUPO = :grupo, MARCA = :marca, MODELO = :modelo, VALOR = :valor, APLICACAO = :descricao,
		GARANTIA = :garantia, ATIVO = :ativo, OUTRO_COD = :outro WHERE CODIGO = :codigo`, { replacements: { ...dados, codigo } });
	return { antes, depois: await ler(codigo) };
};

/** Onde o serviço é usado (tabelas do desktop e da web). */
const USOS = () => [
	['mvto_servicos', 'notas fiscais (movimento de serviços)'],
	['ser_comp', 'orçamentos/pedidos de compra'],
	['ser_orca', 'orçamentos de venda'],
	['ser_cota', 'cotações de compra'],
	['for_serv', 'fornecedores do serviço'],
	['solic_servico', 'solicitações de serviço'],
];

/** Exclui um ou vários (códigos separados por vírgula), tudo ou nada: em uso responde 409 com os vínculos. */
module.exports.excluir = async function (ids) {
	const codigos = [...new Set(String(ids || '').split(',').map((v) => inteiro(helper.verificarDecodificarPk(v))).filter(Boolean))];
	if (!codigos.length) throw new ErroServico('invalido', 'Informe o serviço a excluir.');
	const servicos = [];
	for (const c of codigos) {
		const s = await ler(c);
		if (!s) throw new ErroServico('nao_encontrado', `Serviço ${c} não encontrado.`);
		servicos.push(s);
	}
	const impedidos = [];
	for (const s of servicos) {
		const usos = [];
		for (const [tabela, nome] of USOS()) {
			const r = await consultar(`SELECT COUNT(*) n FROM ${P()}_principal.${tabela} WHERE SERVICO = :c`, { c: s.codigo }).catch(() => [{ n: 0 }]);
			if (Number(r[0].n)) usos.push(`${nome} (${r[0].n})`);
		}
		if (usos.length) impedidos.push({ codigo: s.codigo, descricao: s.descricao, usos });
	}
	if (impedidos.length) {
		throw new ErroServico('em_uso', `Nenhum serviço foi excluído: ${impedidos.length === 1 ? 'o serviço abaixo tem' : 'os serviços abaixo têm'} movimento. Inative em vez de excluir.<ul class="text-left mb-0">${impedidos.map((x) => `<li>${x.codigo} - ${x.descricao}: ${x.usos.join(', ')}</li>`).join('')}</ul>`, { impedidos });
	}
	await db_publico.query(`DELETE FROM ${P()}_publico.cad_serv WHERE CODIGO IN (:codigos)`, { replacements: { codigos } });
	return servicos;
};

module.exports.ErroServico = ErroServico;
module.exports.paraLog = paraLog;
module.exports.ROTULOS = ROTULOS;
