const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const { emUso, referenciaBloqueada } = require('../../utils/usos');
const filtros = require('./estrategia_filtros');

/*
 * CRM e BI > Configurações > Status de oportunidades (1049, código do SAX Web: no desktop a tela
 * TFRM_ConsultaStatusOportunidade não tinha permissão): tabela status_oportunidade_crm do banco principal.
 *
 * Cada status tem nome, cor (TColor do Delphi: inteiro 0x00BBGGRR, como no cadastro de Status) e a situação interna
 * (0 = aberta, 1 = encerrada). O status "encerrada" passa a valer na web: a oportunidade com ele sai das abertas.
 * Nome e cor são únicos no banco; a web recusa o nome repetido sem diferenciar maiúsculas (422).
 * A exclusão confere as oportunidades e o parâmetro do CRM que usam o status e responde 409.
 *
 * A consulta (GET) não é barrada: a lista é usada pela tela de oportunidades e pelos parâmetros do CRM.
 */

const PRI = bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements = {}) => principal.query(sql, { replacements });

const PERMISSAO = '1049';
const ITEM = '1049 - Status de oportunidades';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; ';
const FUNCOES = { '02': 'Novo', '03': 'Alterar', '04': 'Excluir' };
const ACOES = { '02': 'cadastrar status de oportunidades', '03': 'alterar status de oportunidades', '04': 'excluir status de oportunidades' };
const ROTULOS = { descricao: 'Nome', cor: 'Cor', encerrado: 'Situação da oportunidade' };

async function semPermissao(req, res, funcao) {
	if (await helper.verificarPermissao(`${PERMISSAO}.${funcao}`, req.userId)) return false;
	res.status(403).json({
		message: `Você não tem permissão para ${ACOES[funcao]}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}${ITEM} &gt; Marcar ${FUNCOES[funcao]} (${PERMISSAO}.${funcao})</small>`,
	});
	return true;
}

// TColor (0x00BBGGRR) ↔ #rrggbb
const corHex = (cor) => {
	const n = Number(cor) || 0;
	return `#${[n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};
const hexCor = (hex) => {
	const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
	if (!m) return null;
	const v = parseInt(m[1], 16);
	return ((v & 0xFF) << 16) | (v & 0xFF00) | ((v >> 16) & 0xFF);
};

const CAMPOS = () => `s.ID codigo, TRIM(s.NOME_EXTERNO) descricao, s.COR cor, ${filtros.ENCERRADO} encerrado, ${filtros.PADRAO_ENCERRAMENTO()} padrao_encerramento`;
const ORIGEM = () => `${PRI}.status_oportunidade_crm s`;
const ORDENS = { codigo: 's.ID', descricao: 's.NOME_EXTERNO', encerrado: 's.SITUACAO_INTERNA' };

async function condicoes(q, req) {
	const where = ['1 = 1'];
	const repl = {};
	if (q.situacao === 'A') where.push(`${filtros.ENCERRADO} = 'N'`);
	if (q.situacao === 'E') where.push(`${filtros.ENCERRADO} = 'S'`);
	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${texto}%`;
		const partes = ['s.NOME_EXTERNO LIKE :texto'];
		if (/^\d+$/.test(texto)) { partes.push('s.ID = :numero'); repl.numero = Number(texto); }
		where.push(`(${partes.join(' OR ')})`);
	}
	if (q.ids) {
		const ids = String(q.ids).split(',').map(Number).filter((n) => n > 0);
		where.push(ids.length ? `s.ID IN (${ids.join(',')})` : '1 = 0');
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.status_oportunidade.campos(), { permitido: await filtros.status_oportunidade.permitido(req) });
		if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
	}
	return { sql: `WHERE ${where.join(' AND ')}`, repl };
}

function ordenacao(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENS[pedida.campo]) return `${ORDENS[pedida.campo]} ${direcao}, s.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, s.ID ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 's.SITUACAO_INTERNA ASC, s.NOME_EXTERNO ASC, s.ID ASC';
}

const comHex = (r) => ({ ...r, cor: Number(r.cor) || 0, cor_hex: corHex(r.cor) });

/** GET /crm_status_oportunidade — texto, situacao (A aberta / E encerrada), ids, avancado, somente_total, colunas, ordem, offset, limit. */
async function index(req, res) {
	const q = req.query || {};
	try {
		const filtro = await condicoes(q, req);
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${ORIGEM()} ${filtro.sql}`, filtro.repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		const catalogo = filtros.status_oportunidade.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, await filtros.status_oportunidade.permitido(req)).filter((c) => catalogo[c].sql) : [];
		const selecaoExtra = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
		const limit = parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const data = await consultar(`SELECT ${CAMPOS()}${selecaoExtra} FROM ${ORIGEM()} ${filtro.sql} ORDER BY ${ordenacao(q, extras)}${pagina}`, filtro.repl);
		res.json({ total: Number(total), data: data.map(comHex) });
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao listar os status de oportunidades:', erro);
		res.status(500).json({ message: 'Erro ao carregar os status de oportunidades.' });
	}
}

async function lerRegistro(id) {
	const [r] = await consultar(`SELECT ${CAMPOS()},
			(SELECT COUNT(*) FROM ${PRI}.crm_oportunidade o WHERE o.STATUS_OPORTUNIDADE_ID = s.ID) oportunidades
		FROM ${ORIGEM()} WHERE s.ID = :id`, { id: Number(id) || 0 });
	return r ? comHex(r) : null;
}

const paraLog = (r) => r && ({ descricao: r.descricao, cor: r.cor_hex, encerrado: r.encerrado === 'S' ? 'Encerrada' : 'Aberta' });

/** GET /crm_status_oportunidade/:id */
async function read(req, res) {
	try {
		const registro = await lerRegistro(helper.verificarDecodificarPk(req.params.id));
		if (!registro) return res.status(404).json({ message: 'Status de oportunidade não encontrado.' });
		res.json(registro);
	} catch (erro) {
		console.error('Erro ao ler o status de oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao carregar o status de oportunidade.' });
	}
}

/** Valida o corpo ({ descricao, cor: '#rrggbb', encerrado: 'S'|'N' }); na alteração só entram os campos enviados. */
async function montar(body, atual) {
	const criando = !atual;
	const colunas = {};
	const problemas = [];
	const veio = (campo) => criando || body[campo] !== undefined;
	const id = atual ? Number(atual.codigo) : 0;

	if (veio('descricao')) {
		colunas.NOME_EXTERNO = String(body.descricao ?? '').trim();
		if (!colunas.NOME_EXTERNO) problemas.push('Informe o nome.');
		else if (colunas.NOME_EXTERNO.length > 55) problemas.push('O nome deve ter até 55 caracteres.');
		else {
			const [r] = await consultar(`SELECT ID id FROM ${PRI}.status_oportunidade_crm WHERE UPPER(TRIM(NOME_EXTERNO)) = UPPER(:nome) AND ID <> :id LIMIT 1`,
				{ nome: colunas.NOME_EXTERNO, id });
			if (r) problemas.push(`Já existe um status com este nome (código ${r.id}).`);
		}
	}
	if (veio('cor')) {
		const cor = hexCor(body.cor);
		if (cor === null) problemas.push('Escolha a cor.');
		else {
			const [r] = await consultar(`SELECT ID id, TRIM(NOME_EXTERNO) nome FROM ${PRI}.status_oportunidade_crm WHERE COR = :cor AND ID <> :id LIMIT 1`, { cor, id });
			if (r) problemas.push(`A cor já é usada pelo status "${r.nome}" (código ${r.id}); escolha outra.`);
			else colunas.COR = cor;
		}
	}
	if (veio('encerrado')) colunas.SITUACAO_INTERNA = body.encerrado === 'S' || body.encerrado === true ? 1 : 0;
	return { colunas, problemas };
}

/** POST /crm_status_oportunidade */
async function create(req, res) {
	if (await semPermissao(req, res, '02')) return;
	try {
		const { colunas, problemas } = await montar(req.body || {}, null);
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });
		const nomes = Object.keys(colunas);
		const [id] = await principal.query(`INSERT INTO ${PRI}.status_oportunidade_crm (${nomes.join(', ')}) VALUES (${nomes.map((n) => `:${n}`).join(', ')})`,
			{ replacements: colunas, type: QueryTypes.INSERT });
		const depois = await lerRegistro(id);
		await auditoria.registrar(req, { tabela: 'status_oportunidade_crm', entidade: 'Status de oportunidade', rotulos: ROTULOS, registroId: id, acao: 'I', depois: paraLog(depois), descricao: depois.descricao });
		res.status(201).json(depois);
	} catch (erro) {
		console.error('Erro ao cadastrar o status de oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao cadastrar o status de oportunidade.' });
	}
}

/** PUT /crm_status_oportunidade/:id */
async function update(req, res) {
	if (await semPermissao(req, res, '03')) return;
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await lerRegistro(id);
		if (!atual) return res.status(404).json({ message: 'Status de oportunidade não encontrado.' });
		const { colunas, problemas } = await montar(req.body || {}, atual);
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });
		const nomes = Object.keys(colunas);
		if (nomes.length) {
			await executar(`UPDATE ${PRI}.status_oportunidade_crm SET ${nomes.map((n) => `${n} = :${n}`).join(', ')} WHERE ID = :id_registro`, { ...colunas, id_registro: id });
		}
		const depois = await lerRegistro(id);
		await auditoria.registrar(req, { tabela: 'status_oportunidade_crm', entidade: 'Status de oportunidade', rotulos: ROTULOS, registroId: id, acao: 'A', antes: paraLog(atual), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		console.error('Erro ao alterar o status de oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao alterar o status de oportunidade.' });
	}
}

const USOS = () => [
	{ nome: 'oportunidade(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_oportunidade WHERE STATUS_OPORTUNIDADE_ID = :codigo` },
	{ nome: 'parâmetro(s) do CRM (status ao encerrar a estratégia)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_parametros WHERE STATUS_ENCERRA_TAREFA = :codigo` },
];

/** DELETE /crm_status_oportunidade/:ids — tudo ou nada (409 com os vínculos). */
async function remover(req, res) {
	if (await semPermissao(req, res, '04')) return;
	const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
	if (!ids.length) return res.status(422).json({ message: 'Informe os status a excluir.' });
	try {
		const registros = [];
		const emUsoLista = [];
		for (const id of ids) {
			const registro = await lerRegistro(id);
			if (!registro) continue;
			registros.push(registro);
			const usos = await emUso(USOS(), { codigo: id });
			if (usos.length) emUsoLista.push(`${id} - ${registro.descricao}: ${usos.join(', ')}`);
		}
		if (!registros.length) return res.status(404).json({ message: 'Status de oportunidade não encontrado.' });
		if (emUsoLista.length) {
			return res.status(409).json({
				message: `Nenhum status foi excluído: há status em uso por oportunidades ou pelos parâmetros do CRM.<br>${emUsoLista.join('<br>')}`,
				erros: emUsoLista,
			});
		}
		const lista = registros.map((r) => Number(r.codigo));
		await executar(`DELETE FROM ${PRI}.status_oportunidade_crm WHERE ID IN (:lista)`, { lista });
		for (const antes of registros) {
			await auditoria.registrar(req, { tabela: 'status_oportunidade_crm', entidade: 'Status de oportunidade', rotulos: ROTULOS, registroId: antes.codigo, acao: 'E', antes: paraLog(antes), descricao: antes.descricao });
		}
		res.json({ message: registros.length === 1 ? 'Status excluído.' : `${registros.length} status excluídos.` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `Status em uso em outro cadastro do MaestriaTech (${tabela}); não pode ser excluído.` });
		console.error('Erro ao excluir o status de oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao excluir os status de oportunidades.' });
	}
}

module.exports = { index, read, create, update, delete: remover, filtros: filtros.status_oportunidade.catalogo, corHex, hexCor };
