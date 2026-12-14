const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const { emUso, referenciaBloqueada } = require('../../utils/usos');
const filtros = require('./estrategia_filtros');

/*
 * CRM e BI > Cadastros > Estratégias (194 - Lista de Estratégias; TFRM_ConsultaEstrategia e TFRM_CadastroEstrategia
 * do SAX desktop): tabelas crm_estrategia e crm_estrategia_fase do banco principal.
 *
 * A estratégia é a sequência de fases por onde passam os leads e as oportunidades. As fases são Status
 * (publico.cad_status) marcados como "CRM: fase" (MOSTRAR_FASE), na ordem de crm_estrategia_fase.PRIORIDADE; a fase
 * de um Status marcado como "CRM: encerra a estratégia" encerra a oportunidade.
 *
 * Regras do desktop mantidas: descrição e empresa obrigatórias, descrição única na empresa (o banco também garante),
 * pelo menos uma fase, inativar com a função .05. Novidades da web:
 *   - a estratégia inativa pode ser alterada (o desktop bloqueava); ela só deixa de aparecer para leads e oportunidades;
 *   - fase repetida, fase que não é do CRM e fase inativa (na inclusão) são recusadas (422);
 *   - a fase que tem lead ou oportunidade parado nela não pode sair da estratégia (409 com as quantidades);
 *   - a exclusão confere todos os vínculos e responde 409 (o desktop dependia da chave estrangeira); o caminho é inativar;
 *   - empresa só entre as liberadas ao usuário (Liberação de filial); estratégia de outra empresa responde 404.
 *
 * A consulta (GET) não é barrada: a lista é usada por buscas de outras telas (parâmetros do CRM, leads e oportunidades).
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });

const PERMISSAO = '194';
const ITEM = '194 - Lista de Estratégias';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; ';
const FUNCOES = { '02': 'Inserir', '03': 'Alterar', '04': 'Excluir', '05': 'Inativar' };
const ACOES = { '02': 'cadastrar estratégias', '03': 'alterar estratégias', '04': 'excluir estratégias', '05': 'ativar ou inativar estratégias' };
const ROTULOS = { descricao: 'Descrição', empresa: 'Empresa', ativo: 'Situação', fases: 'Fases (em ordem)' };

async function semPermissao(req, res, funcao) {
	if (await helper.verificarPermissao(`${PERMISSAO}.${funcao}`, req.userId)) return false;
	res.status(403).json({
		message: `Você não tem permissão para ${ACOES[funcao]}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}${ITEM} &gt; Marcar ${FUNCOES[funcao]} (${PERMISSAO}.${funcao})</small>`,
	});
	return true;
}

const CAMPOS = () => `e.ID_ESTRATEGIA codigo, TRIM(e.DESCRICAO) descricao, ${filtros.ATIVA} ativo, e.LIG_ID_EMPRESA empresa,
	TRIM(COALESCE(NULLIF(TRIM(emp.NOME_FANTASIA), ''), emp.RAZAO_SOCIAL)) empresa_nome,
	DATE_FORMAT(${filtros.data('e.DATA_CADASTRO')}, '%Y-%m-%d') data_cadastro, DATE_FORMAT(${filtros.data('e.DATA_ALTERACAO')}, '%Y-%m-%d') data_alteracao,
	${filtros.FASES()} qtd_fases, ${filtros.FASES_TEXTO()} fases_texto`;
const ORIGEM = () => `${PRI}.crm_estrategia e LEFT JOIN ${PRI}.empresas emp ON emp.FILIAL = e.LIG_ID_EMPRESA`;
const ORDENS = {
	codigo: 'e.ID_ESTRATEGIA', descricao: 'e.DESCRICAO', ativo: `${filtros.ATIVA}`, empresa: 'e.LIG_ID_EMPRESA',
	data_cadastro: 'e.DATA_CADASTRO', data_alteracao: 'e.DATA_ALTERACAO', qtd_fases: 'qtd_fases',
};

// Condições da listagem (filtros rápidos, avançado e empresas liberadas); lança ErroFiltro com filtro avançado inválido
async function condicoes(q, req) {
	const where = ['1 = 1'];
	const repl = {};
	if (q.situacao === 'S') where.push(`${filtros.ATIVA} = 'S'`);
	if (q.situacao === 'N') where.push(`${filtros.ATIVA} = 'N'`);
	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${texto}%`;
		const partes = ['e.DESCRICAO LIKE :texto'];
		if (/^\d+$/.test(texto)) { partes.push('e.ID_ESTRATEGIA = :numero'); repl.numero = Number(texto); }
		where.push(`(${partes.join(' OR ')})`);
	}
	if (Number(q.empresa) > 0) { where.push('e.LIG_ID_EMPRESA = :empresa'); repl.empresa = Number(q.empresa); }
	if (q.ids) {
		const ids = String(q.ids).split(',').map(Number).filter((n) => n > 0);
		where.push(ids.length ? `e.ID_ESTRATEGIA IN (${ids.join(',')})` : '1 = 0');
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.estrategia.campos(), { permitido: await filtros.estrategia.permitido(req) });
		if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
	}
	return { sql: `WHERE ${where.join(' AND ')}${await filiais.condicao(req, 'e.LIG_ID_EMPRESA')}`, repl };
}

function ordenacao(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENS[pedida.campo]) return `${ORDENS[pedida.campo]} ${direcao}, e.ID_ESTRATEGIA ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, e.ID_ESTRATEGIA ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'e.DESCRICAO ASC, e.ID_ESTRATEGIA ASC';
}

/** GET /crm_estrategia — texto, situacao (S/N), empresa, ids, avancado, somente_total, colunas, ordem, offset, limit (-1 = todos). */
async function index(req, res) {
	const q = req.query || {};
	try {
		const filtro = await condicoes(q, req);
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${ORIGEM()} ${filtro.sql}`, filtro.repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		const catalogo = filtros.estrategia.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, await filtros.estrategia.permitido(req)).filter((c) => catalogo[c].sql) : [];
		const selecaoExtra = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
		const limit = parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const data = await consultar(`SELECT ${CAMPOS()}${selecaoExtra} FROM ${ORIGEM()} ${filtro.sql} ORDER BY ${ordenacao(q, extras)}${pagina}`, filtro.repl);
		res.json({ total: Number(total), data });
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao listar as estratégias do CRM:', erro);
		res.status(500).json({ message: 'Erro ao carregar as estratégias.' });
	}
}

/** Fases da estratégia, em ordem, com o que o cadastro de Status diz de cada uma e quantos leads/oportunidades estão nela. */
function fasesDa(id, transaction) {
	return consultar(`SELECT f.LIG_ID_FASE fase, f.PRIORIDADE prioridade, TRIM(st.DESCRICAO) descricao, st.COR cor,
			IF(st.CODIGO IS NULL, 'N', IF(UPPER(COALESCE(st.SITUACAO, 'True')) = 'FALSE', 'N', 'S')) ativo,
			IF(UPPER(COALESCE(st.ENCERRA_ESTRATEGIA, 'False')) = 'TRUE', 'S', 'N') encerra,
			IF(UPPER(COALESCE(st.CRM_DEFINIR_FASE_MANUALMENTE, 'True')) = 'FALSE', 'N', 'S') manual,
			(SELECT COUNT(*) FROM ${PRI}.crm_oportunidade o WHERE o.LIG_ID_ESTRATEGIA = f.LIG_ID_ESTRATEGIA AND o.LIG_ID_FASE = f.LIG_ID_FASE) oportunidades,
			(SELECT COUNT(*) FROM ${PRI}.crm_lead l WHERE l.LIG_ID_ESTRATEGIA = f.LIG_ID_ESTRATEGIA AND l.LIG_ID_FASE = f.LIG_ID_FASE) leads
		FROM ${PRI}.crm_estrategia_fase f LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = f.LIG_ID_FASE
		WHERE f.LIG_ID_ESTRATEGIA = :id ORDER BY f.PRIORIDADE, f.ID_REGISTRO`, { id }, transaction);
}

/** Registro com as fases; null quando não existe ou é de empresa não liberada ao usuário. */
async function lerRegistro(req, id, transaction) {
	const [r] = await consultar(`SELECT ${CAMPOS()} FROM ${ORIGEM()} WHERE e.ID_ESTRATEGIA = :id${await filiais.condicao(req, 'e.LIG_ID_EMPRESA')}`, { id: Number(id) || 0 }, transaction);
	if (!r) return null;
	r.fases = (await fasesDa(r.codigo, transaction)).map((f) => ({ ...f, cor: Number(f.cor) || 0 }));
	return r;
}

// Valores comparados no log de auditoria
const paraLog = (r) => r && ({
	descricao: r.descricao,
	empresa: r.empresa ? `${r.empresa} - ${r.empresa_nome || ''}`.trim() : '',
	ativo: r.ativo === 'S' ? 'Ativa' : 'Inativa',
	fases: (r.fases || []).map((f, i) => `${i + 1}. ${f.descricao || `fase ${f.fase}`}`).join(' › '),
});

/** GET /crm_estrategia/:id */
async function read(req, res) {
	try {
		const registro = await lerRegistro(req, helper.verificarDecodificarPk(req.params.id));
		if (!registro) return res.status(404).json({ message: 'Estratégia não encontrada.' });
		res.json(registro);
	} catch (erro) {
		console.error('Erro ao ler a estratégia do CRM:', erro);
		res.status(500).json({ message: 'Erro ao carregar a estratégia.' });
	}
}

const texto = (v) => String(v ?? '').trim();

/**
 * Valida o corpo. Na alteração só entram os campos enviados. Devolve { colunas, fases (null = não mudam), problemas }.
 * `fases`: códigos dos Status, na ordem.
 */
async function montar(req, body, atual) {
	const criando = !atual;
	const colunas = {};
	const problemas = [];
	const veio = (campo) => criando || body[campo] !== undefined;

	if (veio('descricao')) {
		colunas.DESCRICAO = texto(body.descricao);
		if (!colunas.DESCRICAO) problemas.push('Informe a descrição.');
		else if (colunas.DESCRICAO.length > 100) problemas.push('A descrição deve ter até 100 caracteres.');
	}
	if (veio('empresa')) {
		const empresa = Number(body.empresa) || 0;
		if (!empresa) problemas.push('Escolha a empresa.');
		else if (!(await filiais.liberada(req, empresa))) problemas.push(`A empresa ${empresa} não está liberada para você.`);
		else {
			const [emp] = await consultar(`SELECT FILIAL FROM ${PRI}.empresas WHERE FILIAL = :empresa`, { empresa });
			if (!emp) problemas.push(`A empresa ${empresa} não existe.`);
			else colunas.LIG_ID_EMPRESA = empresa;
		}
	}
	if (body.ativo !== undefined) colunas.SITUACAO = body.ativo === 'N' || body.ativo === false ? 'False' : 'True';
	else if (criando) colunas.SITUACAO = 'True';

	let fases = null;
	if (veio('fases')) {
		const lista = (Array.isArray(body.fases) ? body.fases : String(body.fases ?? '').split(',')).map((v) => Number(v) || 0).filter(Boolean);
		if (!lista.length) problemas.push('Inclua pelo menos uma fase.');
		else if (lista.length > 50) problemas.push('A estratégia pode ter até 50 fases.');
		else if (new Set(lista).size !== lista.length) problemas.push('A mesma fase aparece mais de uma vez.');
		else {
			const status = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao,
					IF(UPPER(COALESCE(MOSTRAR_FASE, 'False')) = 'TRUE', 'S', 'N') fase, IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo
				FROM ${PUB}.cad_status WHERE CODIGO IN (:lista)`, { lista });
			const porCodigo = new Map(status.map((s) => [Number(s.codigo), s]));
			const ja = new Set((atual ? atual.fases : []).map((f) => Number(f.fase)));
			for (const codigo of lista) {
				const s = porCodigo.get(codigo);
				if (!s) problemas.push(`O status ${codigo} não existe no cadastro de Status.`);
				else if (s.fase !== 'S') problemas.push(`O status "${s.descricao}" não está marcado como "CRM: fase" no cadastro de Status.`);
				else if (s.ativo !== 'S' && !ja.has(codigo)) problemas.push(`O status "${s.descricao}" está inativo.`);
			}
			fases = lista;
		}
	}
	return { colunas, fases, problemas };
}

// Descrição repetida na mesma empresa (sem diferenciar maiúsculas; o banco também tem a chave única)
async function repetido(colunas, atual) {
	const descricao = colunas.DESCRICAO !== undefined ? colunas.DESCRICAO : atual && atual.descricao;
	const empresa = colunas.LIG_ID_EMPRESA !== undefined ? colunas.LIG_ID_EMPRESA : atual && Number(atual.empresa);
	if (!descricao || !empresa) return null;
	const [r] = await consultar(`SELECT ID_ESTRATEGIA id FROM ${PRI}.crm_estrategia WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:descricao)
		AND LIG_ID_EMPRESA = :empresa AND ID_ESTRATEGIA <> :id LIMIT 1`, { descricao, empresa, id: atual ? Number(atual.codigo) : 0 });
	return r ? `Já existe uma estratégia com esta descrição nesta empresa (código ${r.id}).` : null;
}

/** Fases que saem da estratégia mas têm lead ou oportunidade parado nelas (não podem sair). */
function fasesRetiradasEmUso(atual, fases) {
	if (!atual || !fases) return [];
	const ficam = new Set(fases);
	return atual.fases.filter((f) => !ficam.has(Number(f.fase)) && (Number(f.oportunidades) || Number(f.leads)))
		.map((f) => {
			const usos = [];
			if (Number(f.oportunidades)) usos.push(`${Number(f.oportunidades).toLocaleString('pt-BR')} oportunidade(s)`);
			if (Number(f.leads)) usos.push(`${Number(f.leads).toLocaleString('pt-BR')} lead(s)`);
			return `${f.descricao || `Fase ${f.fase}`}: ${usos.join(' e ')}`;
		});
}

/** Troca as fases: as que ficam mudam de posição, as novas entram e as retiradas saem. */
async function gravarFases(id, fases, transaction) {
	const atuais = await consultar(`SELECT ID_REGISTRO registro, LIG_ID_FASE fase FROM ${PRI}.crm_estrategia_fase WHERE LIG_ID_ESTRATEGIA = :id`, { id }, transaction);
	const porFase = new Map(atuais.map((a) => [Number(a.fase), a.registro]));
	const retiradas = atuais.filter((a) => !fases.includes(Number(a.fase))).map((a) => a.registro);
	if (retiradas.length) await executar(`DELETE FROM ${PRI}.crm_estrategia_fase WHERE ID_REGISTRO IN (:retiradas)`, { retiradas }, transaction);
	for (const [i, fase] of fases.entries()) {
		if (porFase.has(fase)) {
			await executar(`UPDATE ${PRI}.crm_estrategia_fase SET PRIORIDADE = :prioridade WHERE ID_REGISTRO = :registro`, { prioridade: i + 1, registro: porFase.get(fase) }, transaction);
		} else {
			await executar(`INSERT INTO ${PRI}.crm_estrategia_fase (LIG_ID_ESTRATEGIA, LIG_ID_FASE, PRIORIDADE, DATA_CADASTRO) VALUES (:id, :fase, :prioridade, CURDATE())`,
				{ id, fase, prioridade: i + 1 }, transaction);
		}
	}
}

/** POST /crm_estrategia — { descricao, empresa, ativo, fases: [códigos dos Status, em ordem] } */
async function create(req, res) {
	if (await semPermissao(req, res, '02')) return;
	try {
		const { colunas, fases, problemas } = await montar(req, req.body || {}, null);
		if (!problemas.length) { const r = await repetido(colunas, null); if (r) problemas.push(r); }
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });

		const id = await principal.transaction(async (transaction) => {
			const nomes = Object.keys(colunas);
			const [novo] = await principal.query(`INSERT INTO ${PRI}.crm_estrategia (${nomes.join(', ')}, DATA_CADASTRO) VALUES (${nomes.map((n) => `:${n}`).join(', ')}, CURDATE())`,
				{ replacements: colunas, type: QueryTypes.INSERT, transaction });
			await gravarFases(novo, fases, transaction);
			return novo;
		});
		const depois = await lerRegistro(req, id);
		await auditoria.registrar(req, { tabela: 'crm_estrategia', entidade: 'Estratégia', rotulos: ROTULOS, registroId: id, acao: 'I', depois: paraLog(depois), descricao: depois.descricao });
		res.status(201).json(depois);
	} catch (erro) {
		console.error('Erro ao cadastrar a estratégia do CRM:', erro);
		res.status(500).json({ message: 'Erro ao cadastrar a estratégia.' });
	}
}

/** PUT /crm_estrategia/:id — os mesmos campos do POST; só os enviados mudam. Mudar a situação exige também a .05. */
async function update(req, res) {
	if (await semPermissao(req, res, '03')) return;
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await lerRegistro(req, id);
		if (!atual) return res.status(404).json({ message: 'Estratégia não encontrada.' });

		const { colunas, fases, problemas } = await montar(req, req.body || {}, atual);
		if (colunas.SITUACAO !== undefined && (colunas.SITUACAO === 'True') !== (atual.ativo === 'S') && await semPermissao(req, res, '05')) return;
		if (!problemas.length && (colunas.DESCRICAO !== undefined || colunas.LIG_ID_EMPRESA !== undefined)) { const r = await repetido(colunas, atual); if (r) problemas.push(r); }
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });

		const presas = fasesRetiradasEmUso(atual, fases);
		if (presas.length) {
			return res.status(409).json({
				message: `Estas fases não podem sair da estratégia porque têm leads ou oportunidades parados nelas. Mude-os de fase antes ou mantenha a fase.<br>${presas.join('<br>')}`,
				erros: presas,
			});
		}

		await principal.transaction(async (transaction) => {
			const nomes = Object.keys(colunas);
			await executar(`UPDATE ${PRI}.crm_estrategia SET ${nomes.map((n) => `${n} = :${n}`).concat('DATA_ALTERACAO = CURDATE()').join(', ')} WHERE ID_ESTRATEGIA = :id_registro`,
				{ ...colunas, id_registro: id }, transaction);
			if (fases) await gravarFases(id, fases, transaction);
		});
		const depois = await lerRegistro(req, id);
		await auditoria.registrar(req, { tabela: 'crm_estrategia', entidade: 'Estratégia', rotulos: ROTULOS, registroId: id, acao: 'A', antes: paraLog(atual), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		console.error('Erro ao alterar a estratégia do CRM:', erro);
		res.status(500).json({ message: 'Erro ao alterar a estratégia.' });
	}
}

const USOS = () => [
	{ nome: 'lead(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_lead WHERE LIG_ID_ESTRATEGIA = :codigo` },
	{ nome: 'oportunidade(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_oportunidade WHERE LIG_ID_ESTRATEGIA = :codigo` },
	{ nome: 'parâmetro(s) do CRM (estratégia padrão)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_parametros WHERE estrategia_padrao = :codigo` },
	{ nome: 'parâmetro(s) de evento (padrões para leads)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_parametros_evento WHERE LIG_ID_ESTRATEGIA = :codigo` },
	{ nome: 'empresa(s) (estratégia do carrinho perdido)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.empresas WHERE ESTRATEGIA_CARRINHO_PERDIDO_ID = :codigo` },
];

/** DELETE /crm_estrategia/:ids — tudo ou nada: com alguma em uso, nenhuma é excluída (409 com os vínculos). As fases saem junto. */
async function remover(req, res) {
	if (await semPermissao(req, res, '04')) return;
	const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
	if (!ids.length) return res.status(422).json({ message: 'Informe as estratégias a excluir.' });
	try {
		const registros = [];
		const emUsoLista = [];
		for (const id of ids) {
			const registro = await lerRegistro(req, id);
			if (!registro) continue;
			registros.push(registro);
			const usos = await emUso(USOS(), { codigo: id });
			if (usos.length) emUsoLista.push(`${id} - ${registro.descricao}: ${usos.join(', ')}`);
		}
		if (!registros.length) return res.status(404).json({ message: 'Estratégia(s) não encontrada(s).' });
		if (emUsoLista.length) {
			return res.status(409).json({
				message: `Nenhuma estratégia foi excluída: há estratégias em uso, que devem ser inativadas.<br>${emUsoLista.join('<br>')}`,
				erros: emUsoLista,
			});
		}
		const lista = registros.map((r) => Number(r.codigo));
		await principal.transaction(async (transaction) => {
			await executar(`DELETE FROM ${PRI}.crm_estrategia_fase WHERE LIG_ID_ESTRATEGIA IN (:lista)`, { lista }, transaction);
			await executar(`DELETE FROM ${PRI}.crm_estrategia WHERE ID_ESTRATEGIA IN (:lista)`, { lista }, transaction);
		});
		for (const antes of registros) {
			await auditoria.registrar(req, { tabela: 'crm_estrategia', entidade: 'Estratégia', rotulos: ROTULOS, registroId: antes.codigo, acao: 'E', antes: paraLog(antes), descricao: antes.descricao });
		}
		res.json({ message: registros.length === 1 ? 'Estratégia excluída.' : `${registros.length} estratégias excluídas.` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `Estratégia em uso em outro cadastro do MaestriaTech (${tabela}); inative em vez de excluir.` });
		console.error('Erro ao excluir a estratégia do CRM:', erro);
		res.status(500).json({ message: 'Erro ao excluir as estratégias.' });
	}
}

/** GET /crm_estrategia/opcoes — empresas liberadas ao usuário e Status marcados como fase (para o formulário). */
async function opcoes(req, res) {
	try {
		const [empresas, fases] = await Promise.all([
			filtros.empresas(req),
			consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, COR cor, IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo,
					IF(UPPER(COALESCE(ENCERRA_ESTRATEGIA, 'False')) = 'TRUE', 'S', 'N') encerra,
					IF(UPPER(COALESCE(CRM_DEFINIR_FASE_MANUALMENTE, 'True')) = 'FALSE', 'N', 'S') manual
				FROM ${PUB}.cad_status WHERE UPPER(COALESCE(MOSTRAR_FASE, 'False')) = 'TRUE' ORDER BY DESCRICAO`).catch(() => []),
		]);
		res.json({ empresas: empresas.map((e) => ({ codigo: e.valor, texto: e.texto })), fases: fases.map((f) => ({ ...f, cor: Number(f.cor) || 0 })) });
	} catch (erro) {
		console.error('Erro ao carregar as opções da estratégia:', erro);
		res.status(500).json({ message: 'Erro ao carregar as empresas e as fases.' });
	}
}

module.exports = { index, read, create, update, delete: remover, opcoes, filtros: filtros.estrategia.catalogo };
