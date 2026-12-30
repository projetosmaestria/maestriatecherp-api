const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const xlog = require('../../databases/sq_xlog');
const bancoEmpresa = require('../../utils/banco_empresa');
const { literalLike } = require('../../utils/listagem_sql');
const { prazo } = require('../../mcp/conexoes');
const { nome: nomeDoAssistente } = require('../../mcp/clientes');
const f = require('../../controllers/parametro/assistentes_filtros');

/* Conexões dos assistentes de IA e o registro das consultas para a tela Assistentes conectados. */

const DE = () => `FROM assistente_conexao c LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend v ON v.CODIGO = c.COLABORADOR_ID
	LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend p ON p.CODIGO = c.CANCELADA_POR`;
// Datas em texto: as conexões dos bancos usam fusos diferentes ao converter para Date
const data = (coluna) => `DATE_FORMAT(${coluna}, '%Y-%m-%d %H:%i:%s')`;
const CAMPOS = () => `c.ID id, c.COLABORADOR_ID colaborador_id, ${f.COLABORADOR} colaborador, c.ASSISTENTE assistente, ${f.SITUACAO} situacao, ${data('c.DATA_AUTORIZACAO')} data_autorizacao,
	${data('c.ULTIMO_USO')} ultimo_uso, ${data('c.VALIDADE')} validade, ${data('c.CANCELADA_EM')} cancelada_em, c.MOTIVO_CANCELAMENTO motivo, ${f.CANCELADA_POR} cancelada_por, c.IP_AUTORIZACAO ip_autorizacao, c.ULTIMO_IP ultimo_ip`;

const consultar = (sql, replacements, banco = principal) => banco.query(sql, { replacements, type: QueryTypes.SELECT });
const doUsuario = ({ todos }) => (todos ? '' : ' AND c.COLABORADOR_ID = :colaborador');
const comNomes = (c) => ({ ...c, assistente_nome: nomeDoAssistente(c.assistente), situacao_nome: f.SITUACOES[c.situacao] || '', motivo_nome: f.MOTIVOS[c.motivo] || '' });

async function listar(q, pagina, quem) {
	const texto = String(q.texto || '').trim().slice(0, 100);
	const situacao = f.SITUACOES[q.situacao] ? q.situacao : '';
	const onde = `WHERE c.SITUACAO <> 'AGUARDANDO'${doUsuario(quem)}${texto ? ` AND (${f.COLABORADOR} LIKE :texto OR c.ASSISTENTE LIKE :texto)` : ''}${situacao ? ` AND ${f.SITUACAO} = :situacao` : ''}${pagina.condicao}`;
	const valores = { ...pagina.valores, ...prazo(), colaborador: quem.colaborador, texto: `%${literalLike(texto)}%`, situacao };
	const [{ total }] = await consultar(`SELECT COUNT(*) total ${DE()} ${onde}`, valores);
	if (String(q.somente_total) === '1') return { total: Number(total) };
	const linhas = await consultar(`SELECT ${CAMPOS()}${pagina.extras} ${DE()} ${onde} ORDER BY ${pagina.ordem} LIMIT :limite OFFSET :inicio`, { ...valores, limite: pagina.limit, inicio: pagina.offset });
	return { total: Number(total), data: linhas.map(comNomes) };
}

/** As conexões pedidas que o usuário pode ver. */
async function porIds(ids, quem) {
	const linhas = await consultar(`SELECT ${CAMPOS()} ${DE()} WHERE c.ID IN (:ids)${doUsuario(quem)}`, { ids, colaborador: quem.colaborador || 0, ...prazo() });
	return linhas.map(comNomes);
}

const ROTULOS_FILTRO = { texto: 'busca', codigo: 'código', situacao: 'situação', periodo: 'período', pagina: 'página', de: 'de', ate: 'até' };
const FORA = new Set(['limite']);
/** {"texto":"parafuso","pagina":1} → "busca: parafuso" */
function descrever(json) {
	let filtros;
	try { filtros = JSON.parse(json || '{}'); } catch (e) { return String(json || ''); } // cortado no tamanho da coluna
	return Object.entries(filtros)
		.filter(([k, v]) => !FORA.has(k) && !(k === 'pagina' && v === 1) && v !== false && v !== '' && v !== null)
		.map(([k, v]) => `${ROTULOS_FILTRO[k] || k.replace(/_/g, ' ')}: ${v === true ? 'sim' : Array.isArray(v) ? v.join(', ') : String(v).replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1')}`)
		.join(' · ');
}

const RESULTADOS = { SUCESSO: 'Respondida', RECUSADA: 'Recusada', ERRO: 'Com erro' };

async function consultas(conexao, q) {
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 25, 1), 100);
	const inicio = Math.max(parseInt(q.offset, 10) || 0, 0);
	const [{ total }] = await consultar('SELECT COUNT(*) total FROM log_assistente WHERE CONEXAO_ID = :conexao', { conexao }, xlog);
	const linhas = await consultar(`SELECT ID id, ${data('DATA_HORA')} data_hora, FERRAMENTA ferramenta, FILTROS filtros, RESULTADO resultado, REGISTROS registros, DURACAO_MS duracao_ms
		FROM log_assistente WHERE CONEXAO_ID = :conexao ORDER BY ID DESC LIMIT :limite OFFSET :inicio`, { conexao, limite, inicio }, xlog);
	return { total: Number(total), data: linhas.map((l) => ({ ...l, ferramenta: f.nomeDaFerramenta(l.ferramenta), filtros: descrever(l.filtros), resultado_nome: RESULTADOS[l.resultado] })) };
}

module.exports = { listar, porIds, consultas, descrever };
