const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const { emUso, referenciaBloqueada } = require('../../utils/usos');
const { rtfParaTexto, ehRtf } = require('../../utils/rtf_texto');
const filtros = require('./cadastros_filtros');

/*
 * CRM e BI > Cadastros do CRM: Mídias (197), Campanhas (196) e Eventos (195), os cadastros do módulo CRM do SAX
 * desktop (TFRM_ConsultaMidia, TFRM_ConsultaCampanhas e TFRM_ConsultaEventos), nas tabelas crm_midias, crm_campanhas
 * e crm_eventos do banco principal. As três telas têm o mesmo funcionamento; o que muda está em CADASTROS.
 *
 * Regras do desktop mantidas: descrição obrigatória; o evento exige a mídia e só aceita campanha ativa ao ser
 * incluído (ou ao trocar de campanha); início não pode ser depois do fim. Registros criados pela integração antiga do
 * SAX Web (SAXWEB_ID preenchido) ficam só para consulta, como no desktop — a única alteração aceita é a situação.
 * Novidades da web: descrição repetida é recusada (sem diferenciar maiúsculas; no evento, dentro da mesma mídia) e a
 * exclusão confere todos os vínculos (o desktop só conferia leads e oportunidades do evento) e responde 409.
 *
 * A consulta (GET) não é barrada: as listas são usadas pelo cadastro de clientes, filtros e buscas de outras telas.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements = {}) => principal.query(sql, { replacements });

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; ';
const dataSql = (coluna) => `DATE_FORMAT(NULLIF(${coluna}, '0000-00-00 00:00:00'), '%Y-%m-%d')`;
const ativoSql = (alias) => `IF(COALESCE(${alias}.ativo, 1) = 0, 'N', 'S')`;

const CADASTROS = {
	midia: {
		tabela: 'crm_midias', alias: 'm', entidade: 'Mídia', nome: 'mídia', plural: 'mídias', artigo: 'a', item: '197 - Lista de Mídias', permissao: '197',
		campos: () => `m.id codigo, TRIM(m.descricao) descricao, ${ativoSql('m')} ativo, ${dataSql('m.data_cadastro')} data_cadastro,
			COALESCE(m.SAXWEB_ID, 0) saxweb_id`,
		origem: () => `${PRI}.crm_midias m`,
		ordens: { codigo: 'm.id', descricao: 'm.descricao', ativo: 'COALESCE(m.ativo, 1)', data_cadastro: 'm.data_cadastro' },
		ordemPadrao: 'm.descricao ASC, m.id ASC',
		busca: ['m.descricao'],
		rotulos: { descricao: 'Descrição', ativo: 'Situação' },
		usos: () => [
			{ nome: 'evento(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_eventos WHERE id_midia = :codigo` },
			{ nome: 'cliente(s)', sql: `SELECT COUNT(*) qtd FROM ${PUB}.cad_clie WHERE MIDIA_CRM_ID = :codigo` },
			{ nome: 'orçamento(s) e pedido(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.cad_orca WHERE MIDIA = :codigo` },
			{ nome: 'nota(s) fiscal(is)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.cad_nf WHERE MIDIA_ID = :codigo` },
			{ nome: 'configuração(ões) da integração RD Station', sql: `SELECT COUNT(*) qtd FROM ${PRI}.integracao_rdstation WHERE MIDIA_CRM_ID = :codigo` },
		],
	},
	campanha: {
		tabela: 'crm_campanhas', alias: 'c', entidade: 'Campanha', nome: 'campanha', plural: 'campanhas', artigo: 'a', item: '196 - Lista de Campanhas', permissao: '196',
		campos: () => `c.id codigo, TRIM(c.descricao) descricao, ${ativoSql('c')} ativo, ${dataSql('c.data_inicial')} data_inicial,
			${dataSql('c.data_final')} data_final, ${filtros.VIGENCIA('c')} vigencia`,
		camposRegistro: () => 'c.observacao',
		origem: () => `${PRI}.crm_campanhas c`,
		ordens: { codigo: 'c.id', descricao: 'c.descricao', ativo: 'COALESCE(c.ativo, 1)', data_inicial: 'c.data_inicial', data_final: 'c.data_final' },
		ordemPadrao: 'c.data_inicial DESC, c.id DESC',
		busca: ['c.descricao'],
		rotulos: { descricao: 'Descrição', ativo: 'Situação', data_inicial: 'Início', data_final: 'Término', observacao: 'Observação' },
		usos: () => [
			{ nome: 'evento(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_eventos WHERE id_campanha = :codigo` },
			{ nome: 'cliente(s)', sql: `SELECT COUNT(*) qtd FROM ${PUB}.cad_clie WHERE CAMPANHA_CRM_ID = :codigo` },
			{ nome: 'orçamento(s) e pedido(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.cad_orca WHERE CAMPANHA = :codigo` },
			{ nome: 'nota(s) fiscal(is)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.cad_nf WHERE CAMPANHA_ID = :codigo` },
			{ nome: 'empresa(s) (campanha do carrinho perdido)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.empresas WHERE CAMPANHA_CARRINHO_PERDIDO_ID = :codigo` },
		],
	},
	evento: {
		tabela: 'crm_eventos', alias: 'e', entidade: 'Evento', nome: 'evento', plural: 'eventos', artigo: 'o', item: '195 - Lista de Eventos', permissao: '195',
		campos: async () => `e.id codigo, TRIM(e.descricao) descricao, TRIM(COALESCE(e.descricao_reduzida, '')) descricao_reduzida,
			e.id_midia midia, TRIM(mm.descricao) midia_descricao, ${ativoSql('mm')} midia_ativa,
			NULLIF(e.id_campanha, 0) campanha, TRIM(cc.descricao) campanha_descricao, IF(cc.id IS NULL, NULL, ${ativoSql('cc')}) campanha_ativa,
			${ativoSql('e')} ativo, ${dataSql('e.data_inicial')} data_inicial, ${dataSql('e.data_final')} data_final,
			${filtros.VIGENCIA('e')} vigencia, COALESCE(e.SAXWEB_ID, 0) saxweb_id,
			${await filtros.temColunaRdStation() ? "TRIM(COALESCE(e.RDSTATION_ID, ''))" : "''"} rdstation_id`,
		origem: () => `${PRI}.crm_eventos e LEFT JOIN ${PRI}.crm_midias mm ON mm.id = e.id_midia LEFT JOIN ${PRI}.crm_campanhas cc ON cc.id = e.id_campanha`,
		ordens: {
			codigo: 'e.id', descricao: 'e.descricao', descricao_reduzida: 'e.descricao_reduzida', ativo: 'COALESCE(e.ativo, 1)',
			data_inicial: 'e.data_inicial', data_final: 'e.data_final', midia: 'mm.descricao', campanha: 'cc.descricao',
		},
		ordemPadrao: 'e.data_inicial DESC, e.id DESC',
		busca: ['e.descricao', 'e.descricao_reduzida'],
		rotulos: {
			descricao: 'Descrição', descricao_reduzida: 'Descrição reduzida', ativo: 'Situação', midia: 'Mídia', campanha: 'Campanha',
			data_inicial: 'Início', data_final: 'Fim', rdstation_id: 'Tag RD Station',
		},
		usos: () => [
			{ nome: 'lead(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_lead WHERE LIG_ID_EVENTO = :codigo` },
			{ nome: 'registro(s) no histórico de leads', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_lead_eventos WHERE LIG_ID_EVENTO = :codigo` },
			{ nome: 'oportunidade(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_oportunidade WHERE LIG_ID_EVENTO = :codigo` },
			{ nome: 'parâmetro(s) do evento (padrões para leads)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_parametros_evento WHERE LIG_ID_EVENTO = :codigo` },
			{ nome: 'parâmetro(s) do CRM (evento padrão)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_parametros WHERE evento_padrao = :codigo` },
			{ nome: 'cadastro(s) do CRM', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_cadastros WHERE id_evento = :codigo` },
			{ nome: 'cliente(s)', sql: `SELECT COUNT(*) qtd FROM ${PUB}.cad_clie WHERE EVENTO_CRM_ID = :codigo` },
			{ nome: 'orçamento(s) e pedido(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.cad_orca WHERE EVENTO = :codigo` },
			{ nome: 'nota(s) fiscal(is)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.cad_nf WHERE EVENTO_ID = :codigo` },
			{ nome: 'empresa(s) (evento do carrinho perdido)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.empresas WHERE EVENTO_CARRINHO_PERDIDO_ID = :codigo` },
		],
	},
};

const FUNCOES = { '02': 'Inserir', '03': 'Alterar', '04': 'Excluir' };
const ACOES = { '02': 'cadastrar', '03': 'alterar', '04': 'excluir' };

async function semPermissao(req, res, def, funcao) {
	if (await helper.verificarPermissao(`${def.permissao}.${funcao}`, req.userId)) return false;
	res.status(403).json({
		message: `Você não tem permissão para ${ACOES[funcao]} ${def.plural}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}${def.item} &gt; Marcar ${FUNCOES[funcao]} (${def.permissao}.${funcao})</small>`,
	});
	return true;
}

const camposDe = async (def) => (typeof def.campos === 'function' ? def.campos() : def.campos);

// Condições da listagem (filtros rápidos e avançado); lança ErroFiltro com filtro avançado inválido
async function condicoes(tipo, def, q, req) {
	const a = def.alias;
	const where = [];
	const repl = {};

	const situacao = String(q.situacao ?? '');
	if (situacao === 'S') where.push(`COALESCE(${a}.ativo, 1) <> 0`);
	if (situacao === 'N') where.push(`COALESCE(${a}.ativo, 1) = 0`);

	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${texto}%`;
		const partes = def.busca.map((c) => `${c} LIKE :texto`);
		if (/^\d+$/.test(texto)) { partes.push(`${a}.id = :numero`); repl.numero = Number(texto); }
		where.push(`(${partes.join(' OR ')})`);
	}

	if (['vigente', 'futuro', 'encerrado'].includes(q.vigencia) && tipo !== 'midia') {
		where.push(`(${filtros.VIGENCIA(a)}) = :vigencia`);
		repl.vigencia = q.vigencia;
	}
	if (tipo === 'evento') {
		if (Number(q.midia) > 0) { where.push('e.id_midia = :midia'); repl.midia = Number(q.midia); }
		if (q.campanha === 'sem') where.push('COALESCE(e.id_campanha, 0) = 0');
		else if (Number(q.campanha) > 0) { where.push('e.id_campanha = :campanha'); repl.campanha = Number(q.campanha); }
	}
	// Buscas de outras telas: ids=1,2,3
	if (q.ids) {
		const ids = String(q.ids).split(',').map(Number).filter((n) => n > 0);
		where.push(ids.length ? `${a}.id IN (${ids.join(',')})` : '1 = 0');
	}

	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros[tipo].campos(), { permitido: await filtros[tipo].permitido(req) });
		if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
	}
	return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', repl };
}

function ordenacao(def, q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && def.ordens[pedida.campo]) return `${def.ordens[pedida.campo]} ${direcao}, ${def.alias}.id ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${def.alias}.id ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return def.ordemPadrao;
}

/** GET /crm_<cadastro> — texto, situacao (S/N), vigencia, midia, campanha (evento), ids, avancado, somente_total, colunas, ordem, offset, limit (-1 = todos). */
const listar = (tipo) => async (req, res) => {
	const def = CADASTROS[tipo];
	const q = req.query || {};
	try {
		const filtro = await condicoes(tipo, def, q, req);
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${def.origem()} ${filtro.sql}`, filtro.repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		// Colunas escolhidas na grid que vêm de expressão SQL (col_<chave>)
		const catalogo = filtros[tipo].colunas();
		const permitido = await filtros[tipo].permitido(req);
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
		const selecaoExtra = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');

		const limit = parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const data = await consultar(`SELECT ${await camposDe(def)}${selecaoExtra} FROM ${def.origem()} ${filtro.sql}
			ORDER BY ${ordenacao(def, q, extras)}${pagina}`, filtro.repl);
		res.json({ total: Number(total), data });
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error(`Erro ao listar ${def.plural} do CRM:`, erro);
		res.status(500).json({ message: `Erro ao carregar ${def.artigo}s ${def.plural}.` });
	}
};

// Registro com os campos da tela (a observação da campanha gravada em RTF pelo desktop volta como texto simples)
async function lerRegistro(tipo, id) {
	const def = CADASTROS[tipo];
	const extra = def.camposRegistro ? `, ${def.camposRegistro()}` : '';
	const [registro] = await consultar(`SELECT ${await camposDe(def)}${extra} FROM ${def.origem()} WHERE ${def.alias}.id = :id`, { id: Number(id) || 0 });
	if (registro && tipo === 'campanha') {
		registro.observacao_rtf = ehRtf(registro.observacao);
		registro.observacao = registro.observacao_rtf ? rtfParaTexto(registro.observacao) : (registro.observacao || '');
	}
	return registro || null;
}

// Valores comparados no log de auditoria (com as descrições da mídia e da campanha do evento)
/** Data do registro (AAAA-MM-DD) como a tela mostra (DD/MM/AAAA), para o histórico de alterações. */
const dataBr = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d.split('-').reverse().join('/') : d || '');

function paraLog(tipo, r) {
	if (!r) return r;
	const dados = { descricao: r.descricao, ativo: r.ativo === 'S' ? 'Ativo' : 'Inativo' };
	if (tipo === 'campanha') Object.assign(dados, { data_inicial: dataBr(r.data_inicial), data_final: dataBr(r.data_final), observacao: r.observacao });
	if (tipo === 'evento') {
		Object.assign(dados, {
			descricao_reduzida: r.descricao_reduzida, data_inicial: dataBr(r.data_inicial), data_final: dataBr(r.data_final), rdstation_id: r.rdstation_id,
			midia: r.midia ? `${r.midia} - ${r.midia_descricao || ''}` : '', campanha: r.campanha ? `${r.campanha} - ${r.campanha_descricao || ''}` : '',
		});
	}
	return dados;
}

/** GET /crm_<cadastro>/:id */
const ler = (tipo) => async (req, res) => {
	const def = CADASTROS[tipo];
	try {
		const registro = await lerRegistro(tipo, helper.verificarDecodificarPk(req.params.id));
		if (!registro) return res.status(404).json({ message: `${def.entidade} não encontrad${def.artigo}.` });
		res.json(registro);
	} catch (erro) {
		console.error(`Erro ao ler ${def.nome} do CRM:`, erro);
		res.status(500).json({ message: `Erro ao carregar ${def.artigo} ${def.nome}.` });
	}
};

const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const texto = (v) => String(v ?? '').trim();

/**
 * Valida o corpo e monta as colunas gravadas. Na alteração só entram os campos enviados.
 * Devolve { colunas, problemas }.
 */
async function montar(tipo, body, atual) {
	const criando = !atual;
	const colunas = {};
	const problemas = [];
	const veio = (campo) => criando || body[campo] !== undefined;

	if (veio('descricao')) {
		colunas.descricao = texto(body.descricao);
		if (!colunas.descricao) problemas.push('Informe a descrição.');
		else if (colunas.descricao.length > 255) problemas.push('A descrição deve ter até 255 caracteres.');
	}
	if (body.ativo !== undefined) colunas.ativo = body.ativo === 'N' || body.ativo === false || body.ativo === 0 ? 0 : 1;
	else if (criando) colunas.ativo = 1;

	if (tipo === 'campanha' || tipo === 'evento') {
		for (const [campo, rotulo] of [['data_inicial', 'Início'], ['data_final', tipo === 'evento' ? 'Fim' : 'Término']]) {
			if (!veio(campo)) continue;
			const v = texto(body[campo]);
			if (!dataValida(v)) problemas.push(`Informe ${rotulo === 'Início' ? 'o início' : `o ${rotulo.toLowerCase()}`} (data válida).`);
			else colunas[campo] = `${v} 00:00:00`;
		}
		const inicio = (colunas.data_inicial || (atual && atual.data_inicial ? `${atual.data_inicial} 00:00:00` : '')).slice(0, 10);
		const fim = (colunas.data_final || (atual && atual.data_final ? `${atual.data_final} 00:00:00` : '')).slice(0, 10);
		if (inicio && fim && inicio > fim) problemas.push(`O início não pode ser depois ${tipo === 'evento' ? 'do fim' : 'do término'}.`);
	}

	if (tipo === 'campanha' && body.observacao !== undefined) {
		const obs = String(body.observacao ?? '');
		// Observação em RTF do desktop que o usuário não mudou continua como está (com a formatação)
		if (!atual || obs !== atual.observacao) colunas.observacao = obs.trim() ? obs : null;
	}

	if (tipo === 'evento') {
		if (veio('descricao_reduzida')) {
			colunas.descricao_reduzida = texto(body.descricao_reduzida) || null;
			if (colunas.descricao_reduzida && colunas.descricao_reduzida.length > 20) problemas.push('A descrição reduzida deve ter até 20 caracteres.');
		}
		if (veio('midia')) {
			const midia = Number(body.midia) || 0;
			if (!midia) problemas.push('Informe a mídia.');
			else {
				const [m] = await consultar(`SELECT id, ${ativoSql('m')} ativo FROM ${PRI}.crm_midias m WHERE m.id = :id`, { id: midia });
				if (!m) problemas.push(`A mídia ${midia} não existe.`);
				else if (m.ativo !== 'S' && (criando || midia !== Number(atual.midia))) problemas.push('A mídia escolhida está inativa.');
				else colunas.id_midia = midia;
			}
		}
		if (veio('campanha')) {
			const campanha = Number(body.campanha) || 0;
			if (!campanha) colunas.id_campanha = null;
			else {
				const [c] = await consultar(`SELECT id, ${ativoSql('c')} ativo FROM ${PRI}.crm_campanhas c WHERE c.id = :id`, { id: campanha });
				// Como no desktop: na inclusão (ou ao trocar de campanha) só vale campanha ativa
				if (!c) problemas.push(`A campanha ${campanha} não existe.`);
				else if (c.ativo !== 'S' && (criando || campanha !== Number(atual.campanha))) problemas.push('A campanha escolhida está inativa.');
				else colunas.id_campanha = campanha;
			}
		}
		if (body.rdstation_id !== undefined && await filtros.temColunaRdStation()) {
			colunas.RDSTATION_ID = texto(body.rdstation_id) || null;
			if (colunas.RDSTATION_ID && colunas.RDSTATION_ID.length > 100) problemas.push('A tag do RD Station deve ter até 100 caracteres.');
		}
	}
	return { colunas, problemas };
}

// Descrição repetida (sem diferenciar maiúsculas); no evento, dentro da mesma mídia
async function repetido(tipo, colunas, atual) {
	const def = CADASTROS[tipo];
	const descricao = colunas.descricao !== undefined ? colunas.descricao : atual && atual.descricao;
	if (!descricao) return null;
	const repl = { descricao, id: atual ? Number(atual.codigo) : 0 };
	let mesmaMidia = '';
	if (tipo === 'evento') {
		repl.midia = colunas.id_midia !== undefined ? colunas.id_midia : Number(atual && atual.midia) || 0;
		mesmaMidia = ' AND id_midia = :midia';
	}
	const [r] = await consultar(`SELECT id FROM ${PRI}.${def.tabela} WHERE UPPER(TRIM(descricao)) = UPPER(:descricao) AND id <> :id${mesmaMidia} LIMIT 1`, repl);
	if (!r) return null;
	return tipo === 'evento'
		? `Já existe um evento com esta descrição nesta mídia (código ${r.id}).`
		: `Já existe ${def.artigo === 'a' ? 'uma' : 'um'} ${def.nome} com esta descrição (código ${r.id}).`;
}

/** POST /crm_<cadastro> */
const criar = (tipo) => async (req, res) => {
	const def = CADASTROS[tipo];
	if (await semPermissao(req, res, def, '02')) return;
	try {
		const { colunas, problemas } = await montar(tipo, req.body || {}, null);
		if (!problemas.length) { const r = await repetido(tipo, colunas, null); if (r) problemas.push(r); }
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });

		if (tipo === 'midia') colunas.data_cadastro = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ');
		const nomes = Object.keys(colunas);
		const [id] = await principal.query(`INSERT INTO ${PRI}.${def.tabela} (${nomes.join(', ')}) VALUES (${nomes.map((n) => `:${n}`).join(', ')})`,
			{ replacements: colunas, type: QueryTypes.INSERT });
		const depois = await lerRegistro(tipo, id);
		await auditoria.registrar(req, { tabela: def.tabela, entidade: def.entidade, rotulos: def.rotulos, registroId: id, acao: 'I', depois: paraLog(tipo, depois), descricao: depois.descricao });
		res.status(201).json(depois);
	} catch (erro) {
		console.error(`Erro ao cadastrar ${def.nome} do CRM:`, erro);
		res.status(500).json({ message: `Erro ao cadastrar ${def.artigo} ${def.nome}.` });
	}
};

/** PUT /crm_<cadastro>/:id */
const alterar = (tipo) => async (req, res) => {
	const def = CADASTROS[tipo];
	if (await semPermissao(req, res, def, '03')) return;
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await lerRegistro(tipo, id);
		if (!atual) return res.status(404).json({ message: `${def.entidade} não encontrad${def.artigo}.` });

		const body = { ...(req.body || {}) };
		// Registro da integração antiga: só a situação muda (como no desktop, que não deixa alterar)
		if (Number(atual.saxweb_id)) {
			for (const campo of Object.keys(body)) if (campo !== 'ativo') delete body[campo];
		}
		const { colunas, problemas } = await montar(tipo, body, atual);
		if (!problemas.length && colunas.descricao !== undefined) { const r = await repetido(tipo, colunas, atual); if (r) problemas.push(r); }
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });

		const nomes = Object.keys(colunas);
		if (nomes.length) {
			await executar(`UPDATE ${PRI}.${def.tabela} SET ${nomes.map((n) => `${n} = :${n}`).join(', ')} WHERE id = :id_registro`, { ...colunas, id_registro: id });
		}
		const depois = await lerRegistro(tipo, id);
		await auditoria.registrar(req, { tabela: def.tabela, entidade: def.entidade, rotulos: def.rotulos, registroId: id, acao: 'A', antes: paraLog(tipo, atual), depois: paraLog(tipo, depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		console.error(`Erro ao alterar ${def.nome} do CRM:`, erro);
		res.status(500).json({ message: `Erro ao alterar ${def.artigo} ${def.nome}.` });
	}
};

/** DELETE /crm_<cadastro>/:ids — tudo ou nada: com algum registro em uso, nenhum é excluído (409 com os vínculos). */
const excluir = (tipo) => async (req, res) => {
	const def = CADASTROS[tipo];
	if (await semPermissao(req, res, def, '04')) return;
	const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
	if (!ids.length) return res.status(422).json({ message: `Informe ${def.artigo}s ${def.plural} a excluir.` });
	try {
		const registros = [];
		const emUsoLista = [];
		for (const id of ids) {
			const registro = await lerRegistro(tipo, id);
			if (!registro) continue;
			registros.push(registro);
			const usos = await emUso(def.usos(), { codigo: id });
			if (usos.length) emUsoLista.push(`${id} - ${registro.descricao}: ${usos.join(', ')}`);
		}
		if (!registros.length) return res.status(404).json({ message: `${def.entidade}(s) não encontrad${def.artigo}(s).` });
		if (emUsoLista.length) {
			return res.status(409).json({
				message: `Nenhum${def.artigo === 'a' ? 'a' : ''} ${def.nome} foi excluíd${def.artigo}: há ${def.plural} em uso, que devem ser inativad${def.artigo}s.<br>${emUsoLista.join('<br>')}`,
				// Texto simples (pode ter nomes digitados): o front monta a lista escapada (avisarErroApi)
				erros: emUsoLista,
			});
		}
		await executar(`DELETE FROM ${PRI}.${def.tabela} WHERE id IN (${registros.map((r) => Number(r.codigo)).join(',')})`);
		for (const antes of registros) {
			await auditoria.registrar(req, { tabela: def.tabela, entidade: def.entidade, rotulos: def.rotulos, registroId: antes.codigo, acao: 'E', antes: paraLog(tipo, antes), descricao: antes.descricao });
		}
		res.json({ message: registros.length === 1 ? `${def.entidade} excluíd${def.artigo}.` : `${registros.length} ${def.plural} excluíd${def.artigo}s.` });
	} catch (erro) {
		// Chave estrangeira de outro módulo do desktop impediu a exclusão
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `${def.entidade} em uso em outro cadastro do MaestriaTech (${tabela}); inative em vez de excluir.` });
		console.error(`Erro ao excluir ${def.nome} do CRM:`, erro);
		res.status(500).json({ message: `Erro ao excluir ${def.artigo}s ${def.plural}.` });
	}
};

/** GET /crm_evento/parametros — o que a tela de eventos precisa saber da base (integração RD Station ativa). */
async function parametrosEvento(req, res) {
	try {
		res.json({ rdstation: await filtros.rdStationAtiva(req) });
	} catch (erro) {
		res.json({ rdstation: false });
	}
}

const rotas = (tipo) => ({
	index: listar(tipo), read: ler(tipo), create: criar(tipo), update: alterar(tipo), delete: excluir(tipo), filtros: filtros[tipo].catalogo,
});

module.exports = { midia: rotas('midia'), campanha: rotas('campanha'), evento: rotas('evento'), parametrosEvento, CADASTROS };
