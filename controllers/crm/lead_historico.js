const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const { rtfParaTexto, ehRtf } = require('../../utils/rtf_texto');
const leadFiltros = require('./lead_filtros');
const regras = require('./lead_regras');
const filtros = require('./lead_historico_filtros');

/*
 * CRM e BI > Histórico de leads (443 - Histórico de Leads; TFRM_ConsultaAuditoriaLeads,
 * u_consultaauditoriaclienteLead.pas do SAX desktop): consulta das notas e do histórico automático de todos os leads
 * (crm_lead_auditoria), com o usuário (cad_vend), o lead (crm_lead), a estratégia e a fase, o evento e a mídia.
 * Só consulta: as notas são incluídas na tela do lead (POST /crm_lead/:id/notas).
 *
 * Permissão 443.01 (Permitir). A visibilidade é a mesma dos leads (lead_regras.condicaoVisibilidade: sem a 191.11 só
 * os leads em que o usuário é vendedor, operador, captador ou quem cadastrou; sem a 191.12 sem os vencidos; empresa da
 * estratégia). O desktop filtrava evento e mídia pelo evento do lead; aqui também. Datas 0000-00-00 e 1899-12-30 são vazias.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const texto = (v) => String(v ?? '').trim();
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) && String(v) > '1900-01-01';
const numeros = (v) => [...new Set(String(v ?? '').split(',').map((x) => Number(x) || 0).filter((x) => x > 0))];
const numeroOuNulo = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const memo = (v) => (ehRtf(v) ? rtfParaTexto(v) : String(v || '')).trim();
const nomeVend = leadFiltros.nomeVend;
const dataSql = (c) => `DATE_FORMAT(${regras.data(c)}, '%Y-%m-%d')`;

const CAMPOS = () => `n.ID_AUDITORIA codigo, IF(${filtros.AUTOMATICO}, 'S', 'N') automatico, TRIM(n.STATUS) status, n.mensagem mensagem,
	${dataSql('n.DATA_REGISTRO')} data, IF(n.DATA_REGISTRO > '1900-01-01', TIME_FORMAT(n.HORA_REGISTRO, '%H:%i'), NULL) hora,
	${dataSql('n.DATA_ALTERACAO')} data_alteracao, IF(n.CONTATO_TELEFONICO_EFETUADO = 'S', 'S', 'N') contato_telefonico,
	NULLIF(n.LIG_ID_USUARIO, 0) usuario_id, ${nomeVend('u')} usuario_nome,
	l.ID_LEAD lead_id, TRIM(l.DESCRICAO) lead_nome,
	NULLIF(l.LIG_ID_EVENTO, 0) evento_id, TRIM(ev.descricao) evento_nome, NULLIF(ev.id_midia, 0) midia_id, TRIM(md.descricao) midia_nome,
	NULLIF(l.LIG_ID_ESTRATEGIA, 0) estrategia_id, TRIM(est.DESCRICAO) estrategia_nome,
	NULLIF(l.LIG_ID_FASE, 0) fase_id, TRIM(fa.DESCRICAO) fase_nome, COALESCE(fa.COR, 0) fase_cor`;
const ORIGEM = () => `${PRI()}.crm_lead_auditoria n
	JOIN ${PRI()}.crm_lead l ON l.ID_LEAD = n.LIG_ID_LEAD
	LEFT JOIN ${PUB()}.cad_vend u ON u.CODIGO = n.LIG_ID_USUARIO
	LEFT JOIN ${PRI()}.crm_estrategia est ON est.ID_ESTRATEGIA = l.LIG_ID_ESTRATEGIA
	LEFT JOIN ${PUB()}.cad_status fa ON fa.CODIGO = l.LIG_ID_FASE
	LEFT JOIN ${PUB()}.cad_status si ON si.CODIGO = l.status_lead
	LEFT JOIN ${PRI()}.crm_eventos ev ON ev.id = l.LIG_ID_EVENTO
	LEFT JOIN ${PRI()}.crm_midias md ON md.id = ev.id_midia
	LEFT JOIN ${PUB()}.cad_vend ven ON ven.CODIGO = l.lig_id_responsavel`;
const DATA_HORA = 'n.DATA_REGISTRO {d}, n.HORA_REGISTRO {d}';
const ORDENS = {
	codigo: 'n.ID_AUDITORIA', data_hora: DATA_HORA, usuario: 'usuario_nome', tipo: 'automatico', status: 'n.STATUS',
	lead: 'l.DESCRICAO', evento: 'ev.descricao', midia: 'md.descricao', estrategia: 'est.DESCRICAO', fase: 'fa.DESCRICAO',
	contato_telefonico: 'contato_telefonico', data_alteracao: 'n.DATA_ALTERACAO',
};

/** Condições da listagem (filtros da tela, avançado e visibilidade); lança ErroFiltro com filtro avançado inválido. */
async function condicoes(q, req) {
	const where = ['1 = 1'];
	const repl = {};
	const busca = texto(q.texto);
	if (busca) {
		repl.texto = `%${busca}%`;
		const partes = ['l.DESCRICAO LIKE :texto', 'n.mensagem LIKE :texto', 'n.STATUS LIKE :texto'];
		if (/^\d+$/.test(busca)) { partes.push('l.ID_LEAD = :numero'); repl.numero = Number(busca); }
		where.push(`(${partes.join(' OR ')})`);
	}
	const listas = { usuario: 'n.LIG_ID_USUARIO', evento: 'l.LIG_ID_EVENTO', midia: 'ev.id_midia', estrategia: 'l.LIG_ID_ESTRATEGIA', lead: 'l.ID_LEAD' };
	for (const [chave, coluna] of Object.entries(listas)) {
		const lista = numeros(q[chave]);
		if (lista.length) { where.push(`${coluna} IN (:f_${chave})`); repl[`f_${chave}`] = lista; }
	}
	if (q.tipo === 'automatico') where.push(filtros.AUTOMATICO);
	if (q.tipo === 'manual') where.push(`NOT ${filtros.AUTOMATICO}`);
	if (q.contato_telefonico === 'S') where.push("n.CONTATO_TELEFONICO_EFETUADO = 'S'");
	if (q.contato_telefonico === 'N') where.push("COALESCE(n.CONTATO_TELEFONICO_EFETUADO, 'N') <> 'S'");
	if (dataValida(q.data_de)) { where.push('n.DATA_REGISTRO >= :data_de'); repl.data_de = q.data_de; }
	if (dataValida(q.data_ate)) { where.push("n.DATA_REGISTRO <= :data_ate AND n.DATA_REGISTRO > '1900-01-01'"); repl.data_ate = q.data_ate; }
	if (q.ids) {
		const ids = numeros(q.ids);
		where.push(ids.length ? `n.ID_AUDITORIA IN (${ids.join(',')})` : '1 = 0');
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
		if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
	}
	return { sql: `WHERE ${where.join(' AND ')}${await regras.condicaoVisibilidade(req, 'l')}`, repl };
}

function ordenacao(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENS[pedida.campo]) {
			const ordem = ORDENS[pedida.campo].includes('{d}') ? ORDENS[pedida.campo].replace(/\{d\}/g, direcao) : `${ORDENS[pedida.campo]} ${direcao}`;
			return `${ordem}, n.ID_AUDITORIA ${direcao}`;
		}
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, n.ID_AUDITORIA DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'n.DATA_REGISTRO DESC, n.HORA_REGISTRO DESC, n.ID_AUDITORIA DESC';
}

/** Linha da listagem: nomes nos campos e os códigos em *_id; a mensagem RTF do desktop vira texto. */
function paraLinha(r) {
	const extras = Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith('col_')));
	return {
		codigo: Number(r.codigo), automatico: r.automatico === 'S' ? 'S' : 'N', status: r.status || '', mensagem: memo(r.mensagem),
		data: r.data || null, hora: r.hora || null, data_alteracao: r.data_alteracao || null, contato_telefonico: r.contato_telefonico === 'S' ? 'S' : 'N',
		usuario: r.usuario_nome || '', usuario_id: numeroOuNulo(r.usuario_id),
		lead_id: Number(r.lead_id), lead_nome: r.lead_nome || '',
		evento: r.evento_nome || '', evento_id: numeroOuNulo(r.evento_id), midia: r.midia_nome || '', midia_id: numeroOuNulo(r.midia_id),
		estrategia: r.estrategia_nome || '', estrategia_id: numeroOuNulo(r.estrategia_id),
		fase: r.fase_nome || '', fase_id: numeroOuNulo(r.fase_id), fase_cor: Number(r.fase_cor) || 0,
		...extras,
	};
}

/**
 * GET /crm_lead_historico — texto (nome ou código do lead, mensagem, situação/tipo), usuario, evento, midia, estrategia,
 * lead (códigos separados por vírgula), tipo (manual|automatico), contato_telefonico (S/N), data_de/data_ate (data do
 * registro), ids, avancado, somente_total, colunas, ordem, offset, limit (-1 = todos).
 */
async function index(req, res) {
	if (await filtros.semPermissao(req, res)) return;
	const q = req.query || {};
	try {
		const filtro = await condicoes(q, req);
		const [soma] = await consultar(`SELECT COUNT(*) total FROM ${ORIGEM()} ${filtro.sql}`, filtro.repl);
		const total = Number(soma.total);
		if (q.somente_total === '1' || q.somente_total === 1) return res.json({ total });
		const catalogo = filtros.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, await filtros.permitido(req)).filter((c) => catalogo[c].sql) : [];
		const selecaoExtra = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
		const limit = parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${Math.min(limit, 1000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const data = await consultar(`SELECT ${CAMPOS()}${selecaoExtra} FROM ${ORIGEM()} ${filtro.sql} ORDER BY ${ordenacao(q, extras)}${pagina}`, filtro.repl);
		res.json({ total, data: data.map(paraLinha) });
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao listar o histórico de leads:', erro);
		res.status(500).json({ message: 'Erro ao carregar o histórico de leads.' });
	}
}

module.exports = { index, filtros: filtros.catalogo, condicoes, ordenacao, paraLinha };
