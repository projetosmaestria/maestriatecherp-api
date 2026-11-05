const { Op, QueryTypes } = require('sequelize');
const Sequelize = require('sequelize');
const TipoAdministracao = require('../../models/imobiliaria/tipo_administracao');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/tipo_administracao_filtros');

/*
 * Imobiliária > Cadastros > Tipos de administração (SAX desktop: IMOBILIARIA/forms_cadastro/u_cadastroTipoAdmin.pas
 * e forms_consulta/u_consultaTipoAdmin.pas): regras do cadastro, sem HTTP.
 *   - tipo Própria (P) ou Administrada (A), obrigatório e fixo depois de gravado;
 *   - empresa obrigatória (no desktop só com o parâmetro EXIGIR_EMPRESA; no SAX Web sempre) e liberada ao usuário;
 *   - um tipo de cada por empresa (o desktop conferia na tela; a chave única UK_BOX_TIPOADMIN_EMPRESA garante no banco);
 *   - "contabilizar o recebimento" só com "gerar contas a receber"; repasse só no tipo Administrada; as duas
 *     contabilizações do repasse só com o repasse marcado (o que fica desligado é gravado como N, como no desktop);
 *   - data de cadastro na inclusão e data de alteração em cada alteração;
 *   - tipo usado por imóveis não é excluído (o desktop excluía sem conferir).
 * Registros de empresas não liberadas ao usuário não aparecem e respondem "não encontrado".
 * As regras quebradas viram ErroTipoAdministracao com o tipo do problema.
 */

const TIPOS = filtros.TIPOS;
const SN = ['aluguel_gerar_receber', 'aluguel_contabilizar_recebimento', 'repasse_gerar', 'repasse_contabilizar_pagamento', 'taxa_contabilizar_repasse'];
const COLUNA = {
	aluguel_gerar_receber: 'ALU_GERAR_CT_RECEB',
	aluguel_contabilizar_recebimento: 'ALU_GERAR_CONTAB_BAIXA_RECEB',
	repasse_gerar: 'REPASSE_GERAR_REPASSE',
	repasse_contabilizar_pagamento: 'REPASSE_GERAR_CONTAB_BAIXA_PAGAR',
	taxa_contabilizar_repasse: 'TAXA_GERAR_CONTAB_BAIXA_PAGAR',
};

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso'. */
class ErroTipoAdministracao extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const USOS = [
	{ nome: 'imóvel(is)', sql: 'SELECT LIG_ID_TIPOADMIN codigo, COUNT(*) qtd FROM boxes WHERE LIG_ID_TIPOADMIN IN (:codigos) GROUP BY LIG_ID_TIPOADMIN' },
	{ nome: 'sub-imóvel(is)', sql: 'SELECT LIG_ID_TIPOADMIN codigo, COUNT(*) qtd FROM box_subbox WHERE LIG_ID_TIPOADMIN IN (:codigos) GROUP BY LIG_ID_TIPOADMIN' },
];
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const sn = (v) => (v === true || String(v ?? '').trim().toUpperCase() === 'S' ? 'S' : 'N');
const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements) => principal.query(sql, { replacements });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

const QTD_IMOVEIS = () => Sequelize.literal(filtros.IMOVEIS);
const ORDENACOES = {
	codigo: 'codigo',
	tipo: 'tipo',
	filial: 'filial',
	imoveis: QTD_IMOVEIS(),
	...Object.fromEntries(SN.map((c) => [c, c])),
};

/** Regras de dependência entre as opções (as que ficam desligadas valem N), como o desktop grava. */
function aplicarDependencias(tipo, opcoes) {
	const r = { ...opcoes };
	if (r.aluguel_gerar_receber !== 'S') r.aluguel_contabilizar_recebimento = 'N';
	if (tipo !== 'A') r.repasse_gerar = 'N';
	if (r.repasse_gerar !== 'S') {
		r.repasse_contabilizar_pagamento = 'N';
		r.taxa_contabilizar_repasse = 'N';
	}
	return r;
}

/**
 * Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco.
 * tipoAtual: na alteração, o tipo gravado (não muda, mesmo que a tela mande outro).
 */
function lerDados(corpo, tipoAtual = null) {
	const problemas = [];
	const tipo = tipoAtual || String(corpo.tipo ?? '').trim().toUpperCase();
	if (!TIPOS[tipo]) problemas.push('Escolha o tipo: Própria ou Administrada.');
	const filial = parseInt(corpo.filial, 10) || 0;
	if (filial <= 0) problemas.push('Informe a empresa.');
	const opcoes = aplicarDependencias(tipo, Object.fromEntries(SN.map((c) => [c, sn(corpo[c])])));
	return { dados: { tipo, filial, ...opcoes }, problemas };
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroTipoAdministracao('invalido') com a lista completa. */
async function validar(corpo, { codigoAtual = 0, tipoAtual = null, liberadas = null } = {}) {
	const { dados, problemas } = lerDados(corpo || {}, tipoAtual);
	if (dados.filial > 0) {
		const [empresa] = await consultar("SELECT FILIAL filial FROM empresas WHERE FILIAL = :filial AND COALESCE(ATIVO, 'S') <> 'N'", { filial: dados.filial });
		if (!empresa) problemas.push(`A empresa ${dados.filial} não existe ou está inativa.`);
		else if (liberadas && !liberadas.includes(dados.filial)) problemas.push(`A empresa ${dados.filial} não está liberada para você (Colaboradores > Liberação de filial).`);
		else if (TIPOS[dados.tipo]) {
			const [repetido] = await consultar('SELECT ID_TIPO codigo FROM box_tipoadmin WHERE TIPOADM = :tipo AND LIG_ID_FILIAL = :filial AND ID_TIPO <> :codigo LIMIT 1',
				{ tipo: dados.tipo, filial: dados.filial, codigo: codigoAtual || 0 });
			if (repetido) problemas.push(`A empresa ${dados.filial} já tem o tipo ${TIPOS[dados.tipo]} (código ${repetido.codigo}).`);
		}
	}
	if (problemas.length) throw new ErroTipoAdministracao('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Registro no formato da tela e do log (código codificado, datas AAAA-MM-DD, nomes do tipo e da empresa, imóveis). */
async function ler(codigo, liberadas = null) {
	const [linha] = await consultar(`SELECT t.ID_TIPO codigo, t.TIPOADM tipo, t.LIG_ID_FILIAL filial,
		COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) empresa_nome,
		${SN.map((c) => `IF(t.${COLUNA[c]} = 'S', 'S', 'N') ${c}`).join(', ')},
		${dataSql('t.DATA_CADASTRO')} data_cadastro, ${dataSql('t.DATA_ALTERACAO')} data_alteracao,
		(SELECT COUNT(*) FROM boxes b WHERE b.LIG_ID_TIPOADMIN = t.ID_TIPO) qtd_boxes,
		(SELECT COUNT(*) FROM box_subbox s WHERE s.LIG_ID_TIPOADMIN = t.ID_TIPO) qtd_subbox
		FROM box_tipoadmin t LEFT JOIN empresas e ON e.FILIAL = t.LIG_ID_FILIAL WHERE t.ID_TIPO = :codigo`, { codigo });
	if (!linha || (liberadas && !liberadas.includes(Number(linha.filial)))) return null;
	const { qtd_boxes, qtd_subbox, ...resto } = linha;
	return {
		...resto,
		codigo: helper.verificarCodificarPk(linha.codigo),
		filial: Number(linha.filial) || 0,
		empresa_nome: String(linha.empresa_nome || '').trim(),
		tipo_nome: TIPOS[linha.tipo] || '',
		qtd_imoveis: (Number(qtd_boxes) || 0) + (Number(qtd_subbox) || 0),
	};
}

async function lerOuFalhar(codigo, liberadas = null) {
	const registro = await ler(codigo, liberadas);
	if (!registro) throw new ErroTipoAdministracao('nao_encontrado', `Tipo de administração ${codigo} não encontrado.`);
	return registro;
}

/**
 * Listagem: busca (tipo, empresa ou código), filtros da barra (tipo, empresa), filtro avançado, colunas escolhidas,
 * ordem e página. liberadas: empresas do usuário (null = todas).
 */
async function listar(q, { permitido, liberadas = null }) {
	const where = [];
	if (liberadas) where.push({ filial: { [Op.in]: liberadas.length ? liberadas : [-1] } });
	if (TIPOS[q.tipo]) where.push({ tipo: q.tipo });
	if (parseInt(q.filial, 10) > 0) where.push({ filial: parseInt(q.filial, 10) });

	const texto = String(q.texto || '').trim();
	if (texto) {
		const busca = [Sequelize.where(Sequelize.literal(filtros.EMPRESA), { [Op.like]: `%${texto}%` })];
		const tipos = Object.entries(TIPOS).filter(([, nome]) => nome.toLowerCase().startsWith(texto.toLowerCase())).map(([t]) => t);
		if (tipos.length) busca.push({ tipo: { [Op.in]: tipos } });
		if (/^\d+$/.test(texto)) busca.push({ codigo: codigoReal(texto) }, { filial: parseInt(texto, 10) });
		where.push({ [Op.or]: busca });
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => principal.escape(v))) });
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroTipoAdministracao('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = { [Op.and]: where };
	if (q.somente_total === '1') return { total: await TipoAdministracao.count({ where: condicao }) };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const consulta = {
		where: condicao,
		order: ordenacao(q.ordem, extras),
		attributes: {
			include: [
				[QTD_IMOVEIS(), 'qtd_imoveis'],
				[Sequelize.literal(filtros.EMPRESA), 'empresa_nome'],
				[Sequelize.literal(dataSql('box_tipoadmin.DATA_CADASTRO')), 'data_cadastro'],
				...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]),
			],
		},
		raw: true,
	};
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	if (limite > 0) {
		consulta.limit = limite;
		consulta.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	}
	const [total, linhas] = await Promise.all([TipoAdministracao.count({ where: condicao }), TipoAdministracao.findAll(consulta)]);
	const data = linhas.map((l) => ({
		...l,
		...Object.fromEntries(SN.map((c) => [c, sn(l[c])])),
		codigo: helper.verificarCodificarPk(l.codigo),
		tipo_nome: TIPOS[l.tipo] || '',
		empresa_nome: String(l.empresa_nome || '').trim(),
		qtd_imoveis: Number(l.qtd_imoveis) || 0,
	}));
	return { total, data };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return [[ORDENACOES[pedida.campo], direcao], ['filial', 'ASC'], ['tipo', 'ASC']];
		if (pedida && extras.includes(pedida.campo)) return [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['filial', 'ASC']];
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Por empresa, Própria antes de Administrada (TIPOADM é enum('P','A'): ordena pela posição)
	return [['filial', 'ASC'], ['tipo', 'ASC'], ['codigo', 'ASC']];
}

/** Repetição barrada pela chave única (gravação simultânea com o desktop): mesma mensagem da validação. */
function tratarRepetido(erro, dados) {
	const codigo = erro && (erro.original || erro).code;
	if (codigo === 'ER_DUP_ENTRY') {
		const msg = `A empresa ${dados.filial} já tem o tipo ${TIPOS[dados.tipo]}.`;
		throw new ErroTipoAdministracao('invalido', msg, { erros: [msg] });
	}
	throw erro;
}

async function incluir(corpo, { liberadas = null } = {}) {
	const dados = await validar(corpo, { liberadas });
	let codigo;
	try {
		// DATA_ALTERACAO fica com o padrão da tabela ("nunca alterado"), como o desktop grava
		const [id] = await principal.query(`INSERT INTO box_tipoadmin (TIPOADM, LIG_ID_FILIAL, DATA_CADASTRO, ${SN.map((c) => COLUNA[c]).join(', ')})
			VALUES (:tipo, :filial, :hoje, ${SN.map((c) => `:${c}`).join(', ')})`, { replacements: { ...dados, hoje: hoje() }, type: QueryTypes.INSERT });
		codigo = Number(id) || 0;
	} catch (erro) {
		tratarRepetido(erro, dados);
	}
	return lerOuFalhar(codigo);
}

/** Devolve { antes, depois } para o log. O tipo não muda; as colunas sem campo na tela ficam como estão. */
async function alterar(id, corpo, { liberadas = null } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, liberadas);
	const dados = await validar(corpo, { codigoAtual: codigo, tipoAtual: antes.tipo, liberadas });
	try {
		await executar(`UPDATE box_tipoadmin SET LIG_ID_FILIAL = :filial, DATA_ALTERACAO = :hoje, ${SN.map((c) => `${COLUNA[c]} = :${c}`).join(', ')}
			WHERE ID_TIPO = :codigo`, { ...dados, hoje: hoje(), codigo });
	} catch (erro) {
		tratarRepetido(erro, dados);
	}
	return { antes, depois: await ler(codigo) };
}

/** Usos de cada tipo: Map código → ['323 imóvel(is)', ...]. */
async function usos(codigos) {
	const porCodigo = new Map();
	for (const uso of USOS) {
		try {
			for (const linha of await consultar(uso.sql, { codigos })) {
				const lista = porCodigo.get(Number(linha.codigo)) || [];
				lista.push(`${Number(linha.qtd).toLocaleString('pt-BR')} ${uso.nome}`);
				porCodigo.set(Number(linha.codigo), lista);
			}
		} catch (erro) {
			if (!TABELA_AUSENTE.includes(erro && erro.original && erro.original.code)) throw erro;
		}
	}
	return porCodigo;
}

const descrever = (r) => `${r.tipo_nome} - empresa ${r.filial}${r.empresa_nome ? ` (${r.empresa_nome})` : ''}`;

/**
 * Exclui os tipos informados, tudo ou nada: se algum não existir (ou for de empresa não liberada) ou estiver em uso,
 * nenhum é excluído. Devolve os registros excluídos (para o log).
 */
async function excluir(ids, { liberadas = null } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroTipoAdministracao('invalido', 'Informe os tipos de administração a excluir.');

	const registros = (await Promise.all(codigos.map((c) => ler(c, liberadas)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroTipoAdministracao('nao_encontrado', `Tipo(s) de administração não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros
			.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, nome: descrever(r), usos: emUso.get(codigoReal(r.codigo)) }));
		const lista = bloqueados.map((b) => `${b.nome} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroTipoAdministracao('em_uso', `Nenhum tipo foi excluído. Em uso: ${lista}. Troque o tipo desses imóveis antes de excluir.`, { bloqueados });
	}

	await TipoAdministracao.destroy({ where: { codigo: { [Op.in]: codigos } } });
	return registros;
}

/**
 * Empresas para o formulário: as liberadas ao usuário, com os tipos que cada uma já tem
 * (para a tela avisar antes de gravar) e a empresa do login como sugestão para o cadastro novo.
 */
async function empresasDoFormulario(empresas, filialDoLogin) {
	const tipos = empresas.length
		? await consultar('SELECT LIG_ID_FILIAL filial, TIPOADM tipo, ID_TIPO codigo FROM box_tipoadmin WHERE LIG_ID_FILIAL IN (:filiais)', { filiais: empresas.map((e) => e.filial) })
		: [];
	const lista = empresas.map((e) => ({
		...e,
		tipos: Object.fromEntries(tipos.filter((t) => Number(t.filial) === e.filial).map((t) => [t.tipo, helper.verificarCodificarPk(t.codigo)])),
	}));
	const padrao = lista.some((e) => e.filial === Number(filialDoLogin)) ? Number(filialDoLogin) : (lista[0] ? lista[0].filial : null);
	return { empresas: lista, padrao };
}

module.exports = {
	TIPOS, SN, ErroTipoAdministracao, aplicarDependencias, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir,
	empresasDoFormulario, descrever,
};
