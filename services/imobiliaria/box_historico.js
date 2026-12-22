const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/box_historico_filtros');
const { locacoesDosBoxes } = require('./imovel');

/*
 * Shopping > Histórico de boxes (SAX desktop: SHOPPING/u_consultahistoricoboxes.pas): só consulta. As linhas são
 * gravadas pelo desktop e pelas telas de Boxes e de Locações.
 *   - o box das linhas "Adicionado Box" do desktop é lido do texto (o gravado está errado);
 *   - "Locatário atual" são os das locações ativas do box, por empresa (boxes.ID_LOJA não serve: o desktop grava nela o
 *     número da locação);
 *   - aparece o box de empresa liberada ao usuário ou com locação numa empresa liberada.
 */

class ErroHistorico extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const { SQL, dataSql } = filtros;
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const escaparLike = (t) => String(t).replace(/[\\%_]/g, (c) => `\\${c}`);
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');

const ORDENACOES = { box: 'B.NUMERO', tipo: 'H.TIPO_MVTO', usuario: 'usuario_nome', filial: 'B.LIG_ID_FILIAL' };

function ordenacao(ordemPedida, extras) {
	const desempate = 'H.DATA_MVTO DESC, H.HORA_MVTO DESC, H.ID DESC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && pedida.campo === 'data') return `H.DATA_MVTO ${direcao}, H.HORA_MVTO ${direcao}, H.ID ${direcao}`;
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return desempate;
}

/** Listagem: busca (box, histórico, locatário atual, usuário), tipo, período, box, empresa, filtro avançado e colunas. */
async function listar(q, { permitido, liberadas = null }) {
	const empresas = liberadas ? (liberadas.length ? liberadas.map(Number).join(',') : '-1') : '';
	const emEmpresas = empresas ? ` AND sl.ID_FILIAL IN (${empresas})` : '';
	const where = ['H.ID <> 0'];
	const repl = {};
	if (empresas) {
		where.push(`(B.LIG_ID_FILIAL IN (${empresas}) OR EXISTS (SELECT 1 FROM shp_locacoes_box sb JOIN shp_locacoes sl ON sl.ID_LOCACAO = sb.ID_LOCACAO
			WHERE sb.ID_BOX = ${SQL.box()}${emEmpresas}))`);
	}
	const tipos = [...new Set(String(q.tipo || '').toUpperCase().split(',').filter((t) => filtros.TIPOS[t]))];
	if (tipos.length) where.push(`H.TIPO_MVTO IN (${tipos.map((t) => `'${t}'`).join(',')})`);
	if (dataIso(q.inicio)) { where.push('H.DATA_MVTO >= :inicio'); repl.inicio = q.inicio; }
	if (dataIso(q.fim)) { where.push('H.DATA_MVTO <= :fim'); repl.fim = q.fim; }
	if (parseInt(q.filial, 10) > 0) { where.push('B.LIG_ID_FILIAL = :filial'); repl.filial = parseInt(q.filial, 10); }
	if (parseInt(q.box, 10) > 0) { where.push(`${SQL.box()} = :box`); repl.box = parseInt(q.box, 10); }
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map((c) => parseInt(c, 10)).filter((c) => c > 0))];
		where.push(ids.length ? `H.ID IN (${ids.join(',')})` : '1 = 0');
	}
	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		where.push(`(B.NUMERO LIKE :texto OR H.HISTORICO LIKE :texto OR V.APELIDO LIKE :texto OR V.NOME LIKE :texto OR ${SQL.locatarios(emEmpresas)} LIKE :texto)`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos({ emEmpresas }), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroHistorico('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [t] = await consultar(`SELECT COUNT(*) total FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const total = Number(t && t.total) || 0;
	if (q.somente_total === '1') return { total };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT H.ID codigo, ${SQL.box()} box, TRIM(B.NUMERO) box_nome, IF(B.ID_BOX IS NULL, 'S', 'N') box_excluido, H.TIPO_MVTO tipo, H.HISTORICO historico,
		${dataSql('H.DATA_MVTO')} data, TIME_FORMAT(H.HORA_MVTO, '%H:%i') hora, COALESCE(H.ID_USUARIO, 0) usuario, ${SQL.usuario()} usuario_nome,
		B.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome ${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	const atuais = await locacoesDosBoxes([...new Set(linhas.map((l) => Number(l.box)).filter((b) => b > 0))], liberadas);
	return {
		total,
		data: linhas.map((l) => ({
			...l,
			codigo: Number(l.codigo),
			box: Number(l.box) || 0,
			box_nome: l.box_nome || (Number(l.box) ? (l.box_excluido === 'S' ? `box excluído (${l.box})` : `Box ${l.box}`) : 'não informado'),
			tipo_nome: filtros.TIPOS[l.tipo] || 'Outro',
			historico: l.historico || '',
			hora: l.hora || '',
			usuario: Number(l.usuario) || 0,
			usuario_nome: l.usuario_nome || '',
			filial: Number(l.filial) || 0,
			empresa_nome: String(l.empresa_nome || '').trim(),
			locatarios: atuais.get(Number(l.box)) || [],
		})),
	};
}

module.exports = { ErroHistorico, listar };
