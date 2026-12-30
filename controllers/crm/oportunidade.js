const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const { emUso } = require('../../utils/usos');
const { rtfParaTexto, ehRtf } = require('../../utils/rtf_texto');
const precoVenda = require('../../services/precos/venda');
const filtros = require('./oportunidade_filtros');
const concorrentes = require('./oportunidade_concorrente');
const regras = require('./oportunidade_regras');
const tarefasCrm = require('./oportunidade_tarefas');
const leadRegras = require('./lead_regras');
const { colunasExistentes } = require('../../utils/parametros_cliente');

/*
 * CRM > Oportunidades (190 - CRM Lista de Oportunidades; TFRM_ConsultaOportunidade, TFRM_CadastroOportunidadeAbas
 * e a tela Detalhes do SAX desktop): tabela crm_oportunidade do banco principal, com os produtos
 * (crm_oportunidade_produto), os serviços (crm_oportunidade_servico), os concorrentes (crm_oportunidade_concorrencia,
 * oportunidade_concorrente.js) e as notas (crm_oportunidade_auditoria, o "histórico" do desktop).
 *
 * Regras do desktop mantidas: cliente, colaborador, estratégia, fase, evento e descrição obrigatórios; responsável
 * diferente do colaborador; colaborador só muda com a 190.08; responsável com a 190.09 (qualquer um) ou a 190.10 (só o
 * próprio usuário); fase sempre da estratégia (a primeira ao escolher a estratégia); produto com tabela de preço,
 * unidade e total maior que zero, sem repetir; serviço com total maior que zero, sem repetir; notas com a 190.05 e os
 * registros automáticos do desktop ("Alterou a fase de: [x] para: [y]"...); parâmetro ALTERAR_OPORTUNIDADE_PEDIDO.
 *
 * Defeitos do desktop corrigidos:
 *   - ao alterar, colaborador e responsável não são trocados pelo usuário logado (o desktop trocava e, sem 190.08/190.09,
 *     não deixava gravar);
 *   - a fase que encerra a estratégia vale em qualquer lugar (cadastro e prévia): grava o término efetivo e o status
 *     "ao encerrar" dos parâmetros do CRM da empresa da estratégia (o desktop só fazia pela tela Detalhes, com a empresa
 *     do login); voltar para uma fase aberta limpa o término efetivo (e o status que encerra volta ao primeiro aberto);
 *   - tudo gravado numa transação, com os registros automáticos do desktop depois da gravação (o desktop gravava antes
 *     e deixava registros sem oportunidade);
 *   - a exclusão confere os vínculos (pedidos gerados, tarefas antigas do desktop, chamadas e registros de contato: 409) e,
 *     depois de o usuário confirmar a quantidade (?tarefas=1), leva junto as tarefas do SAX Web (Minhas tarefas), os
 *     itens, os concorrentes e as notas; tem histórico (o desktop não registrava).
 *
 * Visibilidade: a oportunidade segue a empresa da estratégia (Liberação de filial); sem estratégia, vale para todos.
 * A consulta (GET) não é barrada: a lista é usada por buscas de outras telas.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });

const PERMISSAO = '190';
const ITEM = '190 - CRM Lista de Oportunidades';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; ';
const FUNCOES = {
	'02': 'Inserir Novo Registro', '03': 'Alterar Registro', '04': 'Excluir', '05': 'Inserir Nota(Anotações)', '06': 'Exibir Detalhes',
	'07': 'Exibir Funil de Vendas', '08': 'Alterar Colaborador', '09': 'Alterar Responsável', 10: 'Alterar Responsável(Somente alterar para o usuário atual)',
	11: 'Relatórios',
};
const ACOES = {
	'02': 'cadastrar oportunidades', '03': 'alterar oportunidades', '04': 'excluir oportunidades', '05': 'incluir notas nas oportunidades',
	'06': 'ver os detalhes das oportunidades', '07': 'ver o funil de vendas', '08': 'escolher outro colaborador na oportunidade',
	'09': 'escolher o responsável da oportunidade', 11: 'gerar os relatórios e exportar as oportunidades',
};
const ROTULOS = {
	cliente: 'Cliente', descricao: 'Descrição', colaborador: 'Colaborador', responsavel: 'Responsável', estrategia: 'Estratégia', fase: 'Fase',
	status: 'Status', evento: 'Evento', probabilidade: 'Probabilidade', data_inicio: 'Início', data_termino: 'Previsão de término',
	data_termino_efetivo: 'Término efetivo', observacao: 'Observação', produtos: 'Produtos', servicos: 'Serviços', concorrentes: 'Concorrentes',
	lead_origem: 'Lead de origem',
};
const PROBABILIDADE_TEXTO = Object.fromEntries(filtros.PROBABILIDADES.map((p) => [p.valor, p.texto]));
const VALOR_MAXIMO = 99999999.99; // decimal(10,2)
const QTDE_MAXIMA = 99999.99999; // decimal(10,5)
const REGISTRO_DESKTOP = 'REGISTRO DE OPORTUNIDADE';

const pode = (req, funcao) => helper.verificarPermissao(`${PERMISSAO}.${funcao}`, req.userId);
const mensagemPermissao = (funcao, acao) => `Você não tem permissão para ${acao || ACOES[funcao]}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}${ITEM} &gt; Marcar ${FUNCOES[funcao]} (${PERMISSAO}.${funcao})</small>`;

async function semPermissao(req, res, funcao) {
	if (await pode(req, funcao)) return false;
	res.status(403).json({ message: mensagemPermissao(funcao) });
	return true;
}

const texto = (v) => String(v ?? '').trim();
const moeda = (v) => precoVenda.br(v, 2);
const dataBr = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(String(iso || '')) ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const arred = (v, casas = 2) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) && String(v) > '1900-01-01';
const doisDigitos = (n) => String(n).padStart(2, '0');
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
};
const agora = () => {
	const d = new Date();
	return `${hoje()} ${doisDigitos(d.getHours())}:${doisDigitos(d.getMinutes())}:${doisDigitos(d.getSeconds())}`;
};
/** Texto de um campo memo do desktop (RTF vira texto simples). */
const memo = (v) => (ehRtf(v) ? rtfParaTexto(v) : String(v || '')).trim();

const CAMPOS = () => `o.ID_OPORTUNIDADE codigo, o.DESCRICAO descricao, o.OBSERVACAO observacao, UPPER(TRIM(o.PROBABILIDADE)) probabilidade,
	o.LIG_ID_PESSOA cliente, TRIM(cli.NOME) cliente_nome, TRIM(cli.APELIDO) cliente_apelido, TRIM(cli.CPF) cliente_documento,
	TRIM(cli.CIDADE) cliente_cidade, TRIM(cli.ESTADO) cliente_uf, TRIM(cli.TELEFONE_COM) cliente_telefone, TRIM(cli.CELULAR) cliente_celular,
	TRIM(cli.EMAIL) cliente_email, COALESCE(cli.COD_TABELA, 0) cliente_tabela,
	o.LIG_ID_COLABORADOR colaborador, ${filtros.nomeVend('col')} colaborador_nome,
	NULLIF(o.COLABORADOR_RESPONSAVEL_ID, 0) responsavel, ${filtros.nomeVend('resp')} responsavel_nome,
	NULLIF(o.LIG_ID_ESTRATEGIA, 0) estrategia, TRIM(est.DESCRICAO) estrategia_nome, est.LIG_ID_EMPRESA empresa,
	NULLIF(o.LIG_ID_FASE, 0) fase, TRIM(fa.DESCRICAO) fase_nome, COALESCE(fa.COR, 0) fase_cor, IF(${filtros.FASE_ENCERRA}, 'S', 'N') fase_encerra,
	o.STATUS_OPORTUNIDADE_ID status, TRIM(st.NOME_EXTERNO) status_nome, COALESCE(st.COR, 0) status_cor, IF(COALESCE(st.SITUACAO_INTERNA, 0) = 1, 'S', 'N') status_encerra,
	o.LIG_ID_EVENTO evento, TRIM(ev.descricao) evento_nome, NULLIF(o.LIG_ID_CURSO, 0) curso,
	DATE_FORMAT(${filtros.data('o.DATA_INICIO')}, '%Y-%m-%d') data_inicio, DATE_FORMAT(${filtros.data('o.DATA_TERMINO')}, '%Y-%m-%d') data_termino,
	DATE_FORMAT(${filtros.TERMINO_EFETIVO}, '%Y-%m-%d') data_termino_efetivo,
	DATE_FORMAT(${filtros.data('o.DATA_CADASTRO')}, '%Y-%m-%d') data_cadastro, DATE_FORMAT(${filtros.data('o.DATA_ALTERACAO')}, '%Y-%m-%d') data_alteracao,
	ROUND(${filtros.TOTAL_PRODUTOS()}, 2) total_produtos, ROUND(${filtros.TOTAL_SERVICOS()}, 2) total_servicos, ${filtros.TOTAL()} total,
	${filtros.ENCERRADA} encerrada`;
const ORIGEM = () => `${PRI}.crm_oportunidade o
	LEFT JOIN ${PUB}.cad_clie cli ON cli.CODIGO = o.LIG_ID_PESSOA
	LEFT JOIN ${PRI}.crm_estrategia est ON est.ID_ESTRATEGIA = o.LIG_ID_ESTRATEGIA
	LEFT JOIN ${PUB}.cad_status fa ON fa.CODIGO = o.LIG_ID_FASE
	LEFT JOIN ${PRI}.status_oportunidade_crm st ON st.ID = o.STATUS_OPORTUNIDADE_ID
	LEFT JOIN ${PUB}.cad_vend col ON col.CODIGO = o.LIG_ID_COLABORADOR
	LEFT JOIN ${PUB}.cad_vend resp ON resp.CODIGO = o.COLABORADOR_RESPONSAVEL_ID
	LEFT JOIN ${PRI}.crm_eventos ev ON ev.id = o.LIG_ID_EVENTO`;
const ORDENS = {
	codigo: 'o.ID_OPORTUNIDADE', descricao: 'o.DESCRICAO', cliente: 'cli.NOME', estrategia: 'est.DESCRICAO', fase: 'fa.DESCRICAO',
	status: 'st.NOME_EXTERNO', probabilidade: "FIELD(UPPER(TRIM(o.PROBABILIDADE)), 'QUENTE', 'MEDIA', 'FRIA')", colaborador: 'colaborador_nome',
	responsavel: 'responsavel_nome', evento: 'ev.descricao', data_inicio: 'o.DATA_INICIO', data_termino: 'o.DATA_TERMINO',
	data_termino_efetivo: 'o.DATA_TERMINO_EFETIVO', data_cadastro: 'o.DATA_CADASTRO', data_alteracao: 'o.DATA_ALTERACAO',
	total_produtos: 'total_produtos', total_servicos: 'total_servicos', total: 'total', encerrada: 'encerrada',
};
const DATAS_FILTRO = { inicio: 'o.DATA_INICIO', termino: 'o.DATA_TERMINO', cadastro: 'o.DATA_CADASTRO', termino_efetivo: 'DATE(o.DATA_TERMINO_EFETIVO)' };

/** Condição da empresa da estratégia (oportunidade sem estratégia vale para todos). */
async function condicaoEmpresa(req) {
	const condicao = await filiais.condicao(req, 'est.LIG_ID_EMPRESA');
	return condicao ? ` AND (est.ID_ESTRATEGIA IS NULL OR (1 = 1${condicao}))` : '';
}

// Condições da listagem (filtros da tela, avançado e empresas liberadas); lança ErroFiltro com filtro avançado inválido
async function condicoes(q, req) {
	const where = ['1 = 1'];
	const repl = {};
	if (q.situacao === 'A') where.push(`${filtros.ENCERRADA} = 'N'`);
	if (q.situacao === 'E') where.push(`${filtros.ENCERRADA} = 'S'`);
	const busca = texto(q.texto);
	if (busca) {
		repl.texto = `%${busca}%`;
		const partes = ['o.DESCRICAO LIKE :texto', 'cli.NOME LIKE :texto', 'cli.APELIDO LIKE :texto'];
		if (/^\d+$/.test(busca)) { partes.push('o.ID_OPORTUNIDADE = :numero', 'o.LIG_ID_PESSOA = :numero'); repl.numero = Number(busca); }
		const digitos = busca.replace(/\D/g, '');
		if (digitos.length >= 5) { partes.push("REPLACE(REPLACE(REPLACE(cli.CPF, '.', ''), '/', ''), '-', '') LIKE :documento"); repl.documento = `%${digitos}%`; }
		where.push(`(${partes.join(' OR ')})`);
	}
	const numeros = { estrategia: 'o.LIG_ID_ESTRATEGIA', fase: 'o.LIG_ID_FASE', colaborador: 'o.LIG_ID_COLABORADOR', responsavel: 'o.COLABORADOR_RESPONSAVEL_ID', status: 'o.STATUS_OPORTUNIDADE_ID', cliente: 'o.LIG_ID_PESSOA', evento: 'o.LIG_ID_EVENTO' };
	for (const [chave, coluna] of Object.entries(numeros)) {
		if (Number(q[chave]) > 0) { where.push(`${coluna} = :${chave}`); repl[chave] = Number(q[chave]); }
	}
	if (filtros.PROBABILIDADES.some((p) => p.valor === q.probabilidade)) { where.push('UPPER(TRIM(o.PROBABILIDADE)) = :probabilidade'); repl.probabilidade = q.probabilidade; }
	const colunaData = DATAS_FILTRO[q.data_campo] || DATAS_FILTRO.inicio;
	if (dataValida(q.data_de)) { where.push(`${colunaData} >= :data_de`); repl.data_de = q.data_de; }
	if (dataValida(q.data_ate)) { where.push(`${colunaData} <= :data_ate AND ${colunaData} > '1900-01-01'`); repl.data_ate = q.data_ate; }
	if (q.ids) {
		const ids = String(q.ids).split(',').map(Number).filter((n) => n > 0);
		where.push(ids.length ? `o.ID_OPORTUNIDADE IN (${ids.join(',')})` : '1 = 0');
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
		if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
	}
	return { sql: `WHERE ${where.join(' AND ')}${await condicaoEmpresa(req)}`, repl };
}

function ordenacao(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENS[pedida.campo]) return `${ORDENS[pedida.campo]} ${direcao}, o.ID_OPORTUNIDADE ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, o.ID_OPORTUNIDADE DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'o.ID_OPORTUNIDADE DESC';
}

// Descrição e observação do desktop podem estar em RTF: a tela recebe o texto
const VALORES = ['total_produtos', 'total_servicos', 'total'];
function paraTela(r) {
	const valores = Object.fromEntries(VALORES.map((c) => [c, Number(r[c]) || 0]));
	return { ...r, ...valores, descricao: memo(r.descricao), observacao: memo(r.observacao) };
}

/**
 * GET /crm_oportunidade — texto, situacao (A abertas / E encerradas), estrategia, fase, colaborador, responsavel, status,
 * cliente, evento, probabilidade, data_campo (inicio|termino|cadastro|termino_efetivo) + data_de/data_ate, ids, avancado,
 * somente_total, colunas, ordem, offset, limit (-1 = todos). Devolve também os totais dos filtrados.
 */
async function index(req, res) {
	const q = req.query || {};
	try {
		const filtro = await condicoes(q, req);
		const [soma] = await consultar(`SELECT COUNT(*) total, COALESCE(SUM(${filtros.TOTAL_PRODUTOS()}), 0) produtos, COALESCE(SUM(${filtros.TOTAL_SERVICOS()}), 0) servicos
			FROM ${ORIGEM()} ${filtro.sql}`, filtro.repl);
		const total = Number(soma.total);
		if (q.somente_total === '1') return res.json({ total });

		const catalogo = filtros.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, await filtros.permitido(req)).filter((c) => catalogo[c].sql) : [];
		const selecaoExtra = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
		const limit = parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const data = await consultar(`SELECT ${CAMPOS()}${selecaoExtra} FROM ${ORIGEM()} ${filtro.sql} ORDER BY ${ordenacao(q, extras)}${pagina}`, filtro.repl);
		const produtos = arred(soma.produtos);
		const servicos = arred(soma.servicos);
		res.json({ total, totais: { produtos, servicos, total: arred(produtos + servicos) }, data: data.map(paraTela) });
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao listar as oportunidades do CRM:', erro);
		res.status(500).json({ message: 'Erro ao carregar as oportunidades.' });
	}
}

/* ---------- leitura ---------- */

function produtosDa(id, transaction) {
	return consultar(`SELECT p.ID_REGISTRO registro, p.LIG_ID_PRODUTO produto, TRIM(pr.DESCRICAO) descricao, TRIM(pr.REFERENCIA) referencia,
			NULLIF(p.LIG_ID_TABELAPRECO, 0) tabela, TRIM(tp.DESCRICAO) tabela_nome, p.LIG_ID_UNIDMEDIDA unidade, TRIM(u.SIGLA) unidade_sigla,
			COALESCE(u.FATOR_VAL, 1) fator, IF(COALESCE(u.FRACIONAVEL, 'S') = 'N', 'N', 'S') fracionavel,
			p.QUANTIDADE quantidade, p.VALOR_UNITARIO valor_unitario, p.PERC_DESCONTO perc_desconto, p.VALOR_DESCONTO valor_desconto,
			ROUND((p.QUANTIDADE * p.VALOR_UNITARIO) - p.VALOR_DESCONTO, 2) total
		FROM ${PRI}.crm_oportunidade_produto p
		LEFT JOIN ${PUB}.cad_prod pr ON pr.CODIGO = p.LIG_ID_PRODUTO
		LEFT JOIN ${PUB}.tab_precos tp ON tp.CODIGO = p.LIG_ID_TABELAPRECO
		LEFT JOIN ${PUB}.unid_prod u ON u.CODIGO = p.LIG_ID_UNIDMEDIDA
		WHERE p.LIG_ID_OPORTUNIDADE = :id ORDER BY p.ID_REGISTRO`, { id }, transaction)
		.then((l) => l.map((p) => ({ ...p, quantidade: Number(p.quantidade), valor_unitario: Number(p.valor_unitario), perc_desconto: Number(p.perc_desconto), valor_desconto: Number(p.valor_desconto), total: Number(p.total), fator: Number(p.fator) })));
}

function servicosDa(id, transaction) {
	return consultar(`SELECT s.ID_REGISTRO registro, s.LIG_ID_SERVICO servico, TRIM(sv.APLICACAO) descricao,
			s.VALOR_UNITARIO valor_unitario, s.PERC_DESCONTO perc_desconto, s.VALOR_DESCONTO valor_desconto, ROUND(s.VALOR_UNITARIO - s.VALOR_DESCONTO, 2) total
		FROM ${PRI}.crm_oportunidade_servico s LEFT JOIN ${PUB}.cad_serv sv ON sv.CODIGO = s.LIG_ID_SERVICO
		WHERE s.LIG_ID_OPORTUNIDADE = :id ORDER BY s.ID_REGISTRO`, { id }, transaction)
		.then((l) => l.map((s) => ({ ...s, valor_unitario: Number(s.valor_unitario), perc_desconto: Number(s.perc_desconto), valor_desconto: Number(s.valor_desconto), total: Number(s.total) })));
}

/** Fases da estratégia, em ordem, com a cor e se encerram a estratégia. */
function fasesDa(estrategia, transaction) {
	if (!estrategia) return Promise.resolve([]);
	return consultar(`SELECT f.LIG_ID_FASE fase, TRIM(st.DESCRICAO) descricao, COALESCE(st.COR, 0) cor,
			IF(UPPER(COALESCE(st.ENCERRA_ESTRATEGIA, 'False')) = 'TRUE', 'S', 'N') encerra
		FROM ${PRI}.crm_estrategia_fase f LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = f.LIG_ID_FASE
		WHERE f.LIG_ID_ESTRATEGIA = :estrategia ORDER BY f.PRIORIDADE, f.ID_REGISTRO`, { estrategia }, transaction)
		.then((l) => l.map((f) => ({ ...f, fase: Number(f.fase), cor: Number(f.cor) || 0 })));
}

/** Registro (cabeçalho) sem os itens; null quando não existe ou é de empresa não liberada ao usuário. */
async function lerCabecalho(req, id, transaction) {
	const [r] = await consultar(`SELECT ${CAMPOS()}, o.DESCRICAO descricao_gravada, o.OBSERVACAO observacao_gravada FROM ${ORIGEM()}
		WHERE o.ID_OPORTUNIDADE = :id${await condicaoEmpresa(req)}`, { id: Number(id) || 0 }, transaction);
	return r || null;
}

/** A base já tem a coluna do lead de origem (scripts_banco/script_crm_leads.sql)? */
async function temLeadOrigem() {
	return (await colunasExistentes('crm_oportunidade', ['LEAD_ORIGEM_ID']).catch(() => [])).length > 0;
}

/** Lead de origem da oportunidade (crm_oportunidade.LEAD_ORIGEM_ID): { id, nome } ou null. */
async function leadOrigemDa(id, transaction) {
	if (!(await temLeadOrigem())) return null;
	const [r] = await consultar(`SELECT o.LEAD_ORIGEM_ID id, TRIM(l.DESCRICAO) nome FROM ${PRI}.crm_oportunidade o
		LEFT JOIN ${PRI}.crm_lead l ON l.ID_LEAD = o.LEAD_ORIGEM_ID WHERE o.ID_OPORTUNIDADE = :id AND COALESCE(o.LEAD_ORIGEM_ID, 0) > 0`, { id }, transaction);
	return r ? { id: Number(r.id), nome: r.nome || '' } : null;
}

/** Registro completo (itens, concorrentes, fases, pedidos gerados e o lead de origem). */
async function lerRegistro(req, id, transaction) {
	const r = await lerCabecalho(req, id, transaction);
	if (!r) return null;
	const [produtos, servicos, lista, fases, pedidos, leadOrigem] = await Promise.all([
		produtosDa(r.codigo, transaction), servicosDa(r.codigo, transaction), concorrentes.linhas(r.codigo, transaction),
		fasesDa(r.estrategia, transaction), regras.pedidos(r.codigo, transaction), leadOrigemDa(r.codigo, transaction),
	]);
	return {
		...paraTela(r), descricao_rtf: ehRtf(r.descricao_gravada), observacao_rtf: ehRtf(r.observacao_gravada),
		produtos, servicos, concorrentes: lista.map((c) => ({ ...c, valor_proposta: Number(c.valor_proposta) || 0 })), fases, pedidos,
		lead_origem: leadOrigem,
	};
}

const semInternos = ({ descricao_gravada, observacao_gravada, ...resto }) => resto;

// Valores comparados no log de auditoria
const qtd = (v) => precoVenda.br(v, 5).replace(/,?0+$/, '');
const paraLog = (r) => r && ({
	cliente: r.cliente ? `${r.cliente} - ${r.cliente_nome || ''}`.trim() : '',
	descricao: r.descricao,
	colaborador: r.colaborador ? `${r.colaborador} - ${r.colaborador_nome || ''}`.trim() : '',
	responsavel: r.responsavel ? `${r.responsavel} - ${r.responsavel_nome || ''}`.trim() : '',
	estrategia: r.estrategia_nome || '',
	fase: r.fase_nome || '',
	status: r.status_nome || '',
	evento: r.evento_nome || '',
	probabilidade: PROBABILIDADE_TEXTO[r.probabilidade] || r.probabilidade || '',
	data_inicio: dataBr(r.data_inicio),
	data_termino: dataBr(r.data_termino),
	data_termino_efetivo: dataBr(r.data_termino_efetivo),
	observacao: r.observacao,
	produtos: (r.produtos || []).map((p) => `${p.produto} - ${p.descricao || ''} (${qtd(p.quantidade)} ${p.unidade_sigla || ''} × R$ ${moeda(p.valor_unitario)}${Number(p.valor_desconto) > 0 ? ` − R$ ${moeda(p.valor_desconto)}` : ''})`).join('; '),
	servicos: (r.servicos || []).map((s) => `${s.servico} - ${s.descricao || ''} (R$ ${moeda(s.valor_unitario)}${Number(s.valor_desconto) > 0 ? ` − R$ ${moeda(s.valor_desconto)}` : ''})`).join('; '),
	concorrentes: concorrentes.textoLog(r.concorrentes || []),
	lead_origem: r.lead_origem ? `${r.lead_origem.id} - ${r.lead_origem.nome || ''}`.trim() : '',
});

/** GET /crm_oportunidade/:id */
async function read(req, res) {
	try {
		const registro = await lerRegistro(req, helper.verificarDecodificarPk(req.params.id));
		if (!registro) return res.status(404).json({ message: 'Oportunidade não encontrada.' });
		registro.bloqueio_alteracao = await regras.alteracaoBloqueada(registro.codigo);
		res.json(semInternos(registro));
	} catch (erro) {
		console.error('Erro ao ler a oportunidade do CRM:', erro);
		res.status(500).json({ message: 'Erro ao carregar a oportunidade.' });
	}
}

/* ---------- notas e registros automáticos (crm_oportunidade_auditoria) ---------- */

function notasDa(id, limite, transaction) {
	return consultar(`SELECT n.ID_AUDITORIA codigo, IF(n.REGISTRO = 'True', 'S', 'N') automatico, TRIM(n.STATUS) tipo, n.MENSAGEM mensagem,
			DATE_FORMAT(NULLIF(n.DATA_REGISTRO, '0000-00-00'), '%Y-%m-%d') data, TIME_FORMAT(n.HORA_REGISTRO, '%H:%i') hora,
			n.LIG_ID_USUARIO usuario, ${filtros.nomeVend('u')} usuario_nome, IF(n.CONTATO_TELEFONICO_EFETUADO = 'S', 'S', 'N') contato_telefonico
		FROM ${PRI}.crm_oportunidade_auditoria n LEFT JOIN ${PUB}.cad_vend u ON u.CODIGO = n.LIG_ID_USUARIO
		WHERE n.LIG_ID_OPORTUNIDADE = :id ORDER BY n.DATA_REGISTRO DESC, n.HORA_REGISTRO DESC, n.ID_AUDITORIA DESC${limite ? ` LIMIT ${Number(limite)}` : ''}`,
	{ id }, transaction).then((l) => l.map((n) => ({ ...n, mensagem: memo(n.mensagem) })));
}

/** O usuário existe no cadastro de colaboradores? (a nota do desktop tem chave estrangeira para ele) */
async function usuarioDoDesktop(req, transaction) {
	const id = Number(req.userId) || 0;
	if (!id) return 0;
	const [u] = await consultar(`SELECT CODIGO FROM ${PUB}.cad_vend WHERE CODIGO = :id`, { id }, transaction);
	return u ? id : 0;
}

/** Grava as mensagens automáticas do desktop (REGISTRO = 'True'), na mesma transação da gravação. */
async function registrarNoDesktop(req, opId, mensagens, transaction) {
	if (!mensagens.length) return;
	const usuario = await usuarioDoDesktop(req, transaction);
	if (!usuario) return;
	for (const mensagem of mensagens) {
		await executar(`INSERT INTO ${PRI}.crm_oportunidade_auditoria (LIG_ID_OPORTUNIDADE, LIG_ID_USUARIO, REGISTRO, STATUS, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
			VALUES (:op, :usuario, 'True', :status, :mensagem, CURDATE(), CURTIME())`, { op: opId, usuario, status: REGISTRO_DESKTOP, mensagem }, transaction);
	}
}

/** Mensagens do desktop para o que mudou (VerificarRegistroAuditoria do TFRM_CadastroOportunidadeAbas). */
function mensagensDesktop(antes, depois) {
	if (!antes) return ['Novo cadastro de oportunidade.'];
	const m = [];
	if (antes.estrategia_nome !== depois.estrategia_nome) m.push(`Alterou a estratégia de: [${antes.estrategia_nome || ''}] para: [${depois.estrategia_nome || ''}]`);
	if (antes.fase_nome !== depois.fase_nome) m.push(`Alterou a fase de: [${antes.fase_nome || ''}] para: [${depois.fase_nome || ''}]`);
	if (antes.probabilidade !== depois.probabilidade) m.push(`Alterou a probabilidade de: [${antes.probabilidade || ''}] para: [${depois.probabilidade || ''}]`);
	const chaves = (lista, campo) => new Set((lista || []).map((i) => Number(i[campo])));
	const removidos = (a, d) => [...a].some((x) => !d.has(x));
	const incluidos = (a, d) => [...d].some((x) => !a.has(x));
	if (antes.produtos && depois.produtos) {
		const a = chaves(antes.produtos, 'produto');
		const d = chaves(depois.produtos, 'produto');
		if (removidos(a, d)) m.push('removeu um ou mais registros de produtos.');
		if (incluidos(a, d)) m.push('Adicionou um ou mais registros de produtos.');
	}
	if (antes.servicos && depois.servicos) {
		const a = chaves(antes.servicos, 'servico');
		const d = chaves(depois.servicos, 'servico');
		if (removidos(a, d)) m.push('removeu um ou mais registros de serviços.');
		if (incluidos(a, d)) m.push('Adicionou um ou mais registros de serviços.');
	}
	if (antes.data_termino !== depois.data_termino) m.push(`Alterou a data de término de: [${dataBr(antes.data_termino)}] para: [${dataBr(depois.data_termino)}]`);
	if (antes.evento_nome !== depois.evento_nome) m.push(`Alterou o evento de: [${antes.evento_nome || ''}] para: [${depois.evento_nome || ''}]`);
	return m;
}

/** GET /crm_oportunidade/:id/notas — notas e registros automáticos, mais recentes primeiro (limite opcional). */
async function notas(req, res) {
	try {
		const op = await lerCabecalho(req, helper.verificarDecodificarPk(req.params.id));
		if (!op) return res.status(404).json({ message: 'Oportunidade não encontrada.' });
		const limite = Math.min(Math.max(parseInt((req.query || {}).limite, 10) || 0, 0), 500);
		res.json({ data: await notasDa(op.codigo, limite) });
	} catch (erro) {
		console.error('Erro ao ler as notas da oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao carregar as notas da oportunidade.' });
	}
}

/** Tipos de nota: Status marcados como "Histórico / observação" (MOSTRAR_HISTORICO_OBS), como o desktop. */
function tiposNota() {
	return consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB}.cad_status
		WHERE UPPER(COALESCE(MOSTRAR_HISTORICO_OBS, 'False')) = 'TRUE' AND UPPER(COALESCE(SITUACAO, 'True')) <> 'FALSE' ORDER BY DESCRICAO`).catch(() => []);
}

/** POST /crm_oportunidade/:id/notas — { tipo (código do Status), texto, contato_telefonico (S/N) } (190.05). */
async function incluirNota(req, res) {
	if (await semPermissao(req, res, '05')) return;
	try {
		const op = await lerCabecalho(req, helper.verificarDecodificarPk(req.params.id));
		if (!op) return res.status(404).json({ message: 'Oportunidade não encontrada.' });
		const body = req.body || {};
		const problemas = [];
		const tipo = Number(body.tipo) || 0;
		const mensagem = texto(body.texto);
		let tipoTexto = '';
		if (!tipo) problemas.push('Escolha o tipo da nota.');
		else {
			const [t] = await consultar(`SELECT TRIM(DESCRICAO) descricao FROM ${PUB}.cad_status WHERE CODIGO = :tipo AND UPPER(COALESCE(MOSTRAR_HISTORICO_OBS, 'False')) = 'TRUE'`, { tipo });
			if (!t) problemas.push('O tipo escolhido não está marcado como "Histórico / observação" no cadastro de Status.');
			else tipoTexto = String(t.descricao || '').slice(0, 30);
		}
		if (!mensagem) problemas.push('Escreva o texto da nota.');
		else if (mensagem.length > 20000) problemas.push('A nota deve ter até 20.000 caracteres.');
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });

		const usuario = await usuarioDoDesktop(req);
		if (!usuario) return res.status(422).json({ message: 'Seu usuário não está no cadastro de colaboradores: a nota precisa de um colaborador como autor.' });
		const [id] = await principal.query(`INSERT INTO ${PRI}.crm_oportunidade_auditoria (LIG_ID_OPORTUNIDADE, LIG_ID_USUARIO, REGISTRO, STATUS, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO, CONTATO_TELEFONICO_EFETUADO)
			VALUES (:op, :usuario, 'False', :tipo, :mensagem, CURDATE(), CURTIME(), :contato)`,
		{ replacements: { op: op.codigo, usuario, tipo: tipoTexto, mensagem, contato: body.contato_telefonico === 'S' ? 'S' : 'N' }, type: QueryTypes.INSERT });
		await auditoria.registrar(req, {
			tabela: 'crm_oportunidade', entidade: 'Oportunidade', rotulos: { nota: 'Nota' }, registroId: op.codigo, acao: 'A',
			antes: { nota: '' }, depois: { nota: `${tipoTexto}: ${mensagem}`.slice(0, 500) }, descricao: memo(op.descricao),
		});
		res.status(201).json({ codigo: id, data: await notasDa(op.codigo, 0) });
	} catch (erro) {
		console.error('Erro ao incluir a nota da oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao incluir a nota.' });
	}
}

/* ---------- validação e gravação ---------- */

/** Parâmetros do CRM da empresa (evento padrão e status ao encerrar). */
async function parametrosCrm(empresa, transaction) {
	if (!empresa) return {};
	const [p] = await consultar(`SELECT evento_padrao evento, STATUS_ENCERRA_TAREFA status_encerra FROM ${PRI}.crm_parametros WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`,
		{ empresa }, transaction).catch(() => []);
	return p ? { evento: Number(p.evento) || 0, status_encerra: Number(p.status_encerra) || 0 } : {};
}

/** Primeiro status de oportunidade aberto (não encerra a oportunidade). */
async function primeiroStatusAberto(transaction) {
	const [s] = await consultar(`SELECT ID id FROM ${PRI}.status_oportunidade_crm WHERE COALESCE(SITUACAO_INTERNA, 0) <> 1 ORDER BY ID LIMIT 1`, {}, transaction);
	return s ? Number(s.id) : null;
}

/** Texto de memo: o RTF do desktop que o usuário não mudou continua como está (com a formatação). */
function memoParaGravar(novo, atual, campoGravado) {
	if (atual && ehRtf(atual[campoGravado]) && memo(atual[campoGravado]) === novo) return atual[campoGravado];
	return novo;
}

/**
 * Valida o cabeçalho. Na alteração só entram os campos enviados. Devolve { colunas, problemas, negado (mensagem 403) }.
 */
async function montar(req, body, atual) {
	const criando = !atual;
	const colunas = {};
	const problemas = [];
	let negado = null;
	const veio = (campo) => body[campo] !== undefined;
	const usuario = Number(req.userId) || 0;

	// Cliente
	if (criando || veio('cliente')) {
		const cliente = Number(body.cliente) || 0;
		if (!cliente) problemas.push('Escolha o cliente.');
		else if (!atual || cliente !== Number(atual.cliente)) {
			const [c] = await consultar(`SELECT CODIGO, COALESCE(ATIVO, 'S') ativo FROM ${PUB}.cad_clie WHERE CODIGO = :cliente`, { cliente });
			if (!c) problemas.push(`O cliente ${cliente} não existe.`);
			else if (c.ativo === 'N') problemas.push(`O cliente ${cliente} está inativo.`);
			else colunas.LIG_ID_PESSOA = cliente;
		}
	}

	// Colaborador: na inclusão, o usuário logado (outro só com a 190.08); na alteração, o gravado (muda só com a 190.08)
	const podeColaborador = await pode(req, '08');
	let colaborador = atual ? Number(atual.colaborador) || 0 : 0;
	if (criando) {
		const pedido = Number(body.colaborador) || 0;
		if (!podeColaborador) {
			if (pedido && pedido !== usuario) negado = mensagemPermissao('08');
			colaborador = usuario;
		} else colaborador = pedido || usuario;
	} else if (veio('colaborador') && (Number(body.colaborador) || 0) !== colaborador) {
		if (!podeColaborador) negado = mensagemPermissao('08');
		else colaborador = Number(body.colaborador) || 0;
	}
	if (!colaborador) problemas.push('Escolha o colaborador.');
	else if (!atual || colaborador !== Number(atual.colaborador)) {
		const [v] = await consultar(`SELECT CODIGO, COALESCE(ATIVO, 'S') ativo FROM ${PUB}.cad_vend WHERE CODIGO = :colaborador`, { colaborador });
		if (!v) problemas.push(`O colaborador ${colaborador} não existe.`);
		else if (v.ativo === 'N') problemas.push(`O colaborador ${colaborador} está inativo.`);
		else colunas.LIG_ID_COLABORADOR = colaborador;
	}

	// Responsável: 190.09 qualquer um; só a 190.10, o próprio usuário
	let responsavel = atual ? Number(atual.responsavel) || 0 : 0;
	if (criando || veio('responsavel')) {
		const pedido = Number(body.responsavel) || 0;
		if (pedido !== responsavel) {
			if (!(await pode(req, '09')) && !(pedido === usuario && await pode(req, '10'))) {
				negado = negado || mensagemPermissao('09', pedido ? 'escolher o responsável da oportunidade (com a 190.10 você pode escolher só a si mesmo)' : 'retirar o responsável da oportunidade');
			} else {
				if (pedido) {
					const [v] = await consultar(`SELECT CODIGO, COALESCE(ATIVO, 'S') ativo FROM ${PUB}.cad_vend WHERE CODIGO = :pedido`, { pedido });
					if (!v) problemas.push(`O responsável ${pedido} não existe.`);
					else if (v.ativo === 'N') problemas.push(`O responsável ${pedido} está inativo.`);
				}
				responsavel = pedido;
				colunas.COLABORADOR_RESPONSAVEL_ID = pedido || null;
			}
		}
	}
	if (responsavel && colaborador && responsavel === colaborador) problemas.push('O responsável precisa ser diferente do colaborador.');

	// Estratégia (ativa, de empresa liberada) e fase (da estratégia; a primeira ao trocar de estratégia)
	let estrategia = atual ? Number(atual.estrategia) || 0 : 0;
	let empresaEstrategia = atual ? Number(atual.empresa) || 0 : 0;
	let fasesEstrategia = null;
	if (criando || veio('estrategia')) {
		const pedido = Number(body.estrategia) || 0;
		if (!pedido) problemas.push('Escolha a estratégia.');
		else if (pedido !== estrategia) {
			const [e] = await consultar(`SELECT ID_ESTRATEGIA id, LIG_ID_EMPRESA empresa, IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo
				FROM ${PRI}.crm_estrategia WHERE ID_ESTRATEGIA = :pedido`, { pedido });
			if (!e) problemas.push(`A estratégia ${pedido} não existe.`);
			else if (!(await filiais.liberada(req, Number(e.empresa)))) problemas.push(`A estratégia ${pedido} é da empresa ${e.empresa}, que não está liberada para você.`);
			else if (e.ativo !== 'S') problemas.push(`A estratégia ${pedido} está inativa.`);
			else { estrategia = pedido; empresaEstrategia = Number(e.empresa) || 0; colunas.LIG_ID_ESTRATEGIA = pedido; }
		}
	} else if (!estrategia && atual) problemas.push('Escolha a estratégia.');
	if (estrategia) fasesEstrategia = await fasesDa(estrategia);
	const trocouEstrategia = colunas.LIG_ID_ESTRATEGIA !== undefined;
	if (estrategia && fasesEstrategia) {
		const pedido = veio('fase') ? Number(body.fase) || 0 : 0;
		const atualFase = atual ? Number(atual.fase) || 0 : 0;
		if (pedido) {
			if (!fasesEstrategia.some((f) => f.fase === pedido)) problemas.push('A fase escolhida não faz parte da estratégia.');
			else if (pedido !== atualFase || trocouEstrategia) colunas.LIG_ID_FASE = pedido;
		} else if (criando || trocouEstrategia || !fasesEstrategia.some((f) => f.fase === atualFase)) {
			if (!fasesEstrategia.length) problemas.push('A estratégia escolhida não tem fases: inclua as fases em CRM > Cadastros > Estratégias.');
			else colunas.LIG_ID_FASE = fasesEstrategia[0].fase;
		}
	}

	// Evento: obrigatório; padrão dos parâmetros do CRM da empresa da estratégia
	const params = await parametrosCrm(empresaEstrategia);
	if (criando || veio('evento')) {
		let evento = Number(body.evento) || 0;
		if (!evento && criando && params.evento) evento = params.evento;
		if (!evento) problemas.push('Escolha o evento.');
		else if (!atual || evento !== Number(atual.evento)) {
			const [ev] = await consultar(`SELECT id, COALESCE(ativo, 1) ativo FROM ${PRI}.crm_eventos WHERE id = :evento`, { evento });
			if (!ev) problemas.push(`O evento ${evento} não existe.`);
			else if (Number(ev.ativo) === 0) problemas.push(`O evento ${evento} está inativo.`);
			else colunas.LIG_ID_EVENTO = evento;
		}
	}

	// Datas
	let inicio = atual ? atual.data_inicio : null;
	let termino = atual ? atual.data_termino : null;
	if (criando || veio('data_inicio')) {
		inicio = veio('data_inicio') ? texto(body.data_inicio) : hoje();
		if (!dataValida(inicio)) problemas.push('Informe a data de início.');
		else colunas.DATA_INICIO = inicio;
	}
	if (criando || veio('data_termino')) {
		termino = veio('data_termino') ? texto(body.data_termino) : hoje();
		if (!dataValida(termino)) problemas.push('Informe a previsão de término.');
		else colunas.DATA_TERMINO = termino;
	}
	if (dataValida(inicio) && dataValida(termino) && termino < inicio) problemas.push('A previsão de término não pode ser antes do início.');

	// Probabilidade
	if (criando || veio('probabilidade')) {
		const p = texto(body.probabilidade || (criando ? 'QUENTE' : '')).toUpperCase();
		if (!PROBABILIDADE_TEXTO[p]) problemas.push('Escolha a probabilidade: Quente, Média ou Fria.');
		else colunas.PROBABILIDADE = p;
	}

	// Status (obrigatório): padrão o primeiro aberto
	if (veio('status') && !(Number(body.status) || 0)) problemas.push('Escolha o status da oportunidade.');
	else if (veio('status') && (Number(body.status) || 0) !== (atual ? Number(atual.status) || 0 : 0)) {
		const status = Number(body.status) || 0;
		{
			const [s] = await consultar(`SELECT ID FROM ${PRI}.status_oportunidade_crm WHERE ID = :status`, { status });
			if (!s) problemas.push(`O status ${status} não existe.`);
			else colunas.STATUS_OPORTUNIDADE_ID = status;
		}
	} else if (criando) {
		colunas.STATUS_OPORTUNIDADE_ID = await primeiroStatusAberto();
		if (!colunas.STATUS_OPORTUNIDADE_ID) problemas.push('Cadastre um status de oportunidade aberto (CRM > Configurações > Status de oportunidades) ou escolha o status.');
	}

	// Descrição e observação (texto simples; o RTF do desktop é mantido se não mudar)
	if (criando || veio('descricao')) {
		const d = texto(body.descricao);
		if (!d) problemas.push('Informe a descrição da oportunidade.');
		else if (d.length > 20000) problemas.push('A descrição deve ter até 20.000 caracteres.');
		else colunas.DESCRICAO = memoParaGravar(d, atual, 'descricao_gravada');
	}
	if (criando || veio('observacao')) {
		const o = texto(body.observacao);
		if (o.length > 20000) problemas.push('A observação deve ter até 20.000 caracteres.');
		else colunas.OBSERVACAO = memoParaGravar(o, atual, 'observacao_gravada') || null;
	}

	// Lead de origem (decisão 14 dos leads): lead convertido; o cliente da oportunidade é o cliente do lead
	let leadOrigem = null;
	if (veio('lead_origem')) {
		const pedido = Number(body.lead_origem && typeof body.lead_origem === 'object' ? body.lead_origem.id : body.lead_origem) || 0;
		const antes = atual && atual.lead_origem ? Number(atual.lead_origem.id) : 0;
		if (pedido !== antes) {
			if (!(await temLeadOrigem())) problemas.push('Esta base ainda não guarda o lead de origem da oportunidade (falta o script de atualização do banco dos leads).');
			else if (!pedido) colunas.LEAD_ORIGEM_ID = null;
			else if (!(await leadRegras.leadVisivel(req, pedido))) problemas.push(`O lead ${pedido} não existe ou não está liberado para você.`);
			else {
				const conv = await leadRegras.conversao(pedido);
				const cliente = Number(colunas.LIG_ID_PESSOA !== undefined ? colunas.LIG_ID_PESSOA : (atual ? atual.cliente : body.cliente)) || 0;
				if (!conv.convertido) problemas.push(`O lead ${pedido} ainda não foi convertido em cliente: converta o lead antes de criar a oportunidade.`);
				else if (cliente && conv.clientes.length && !conv.clientes.some((c) => c.id === cliente)) {
					problemas.push(`O cliente da oportunidade precisa ser o cliente do lead ${pedido} (${conv.clientes.map((c) => `${c.id} - ${c.nome}`).join(', ')}).`);
				} else { colunas.LEAD_ORIGEM_ID = pedido; leadOrigem = pedido; }
			}
		}
	}

	return { colunas, problemas, negado, fasesEstrategia, empresaEstrategia, statusVeio: veio('status'), leadOrigem };
}

/**
 * Efeito da fase na situação (TFRM_DetalhesOportunidade.AtualizarFaseAtual do desktop, corrigido): entrar numa fase que
 * encerra a estratégia grava o término efetivo e o status "ao encerrar" dos parâmetros do CRM da empresa da estratégia
 * (salvo se o usuário escolheu agora um status que encerra); voltar para uma fase aberta limpa o término efetivo e, se o
 * status encerrava, volta ao primeiro status aberto (salvo se o usuário escolheu o status agora).
 */
async function efeitoDaFase({ atual, fase, fases, empresa, statusEscolhido, transaction }) {
	const extra = {};
	const info = (fases || []).find((f) => f.fase === Number(fase));
	if (!info) return extra;
	const estavaEncerrada = atual && (atual.data_termino_efetivo || atual.fase_encerra === 'S');
	if (info.encerra === 'S') {
		if (!atual || !atual.data_termino_efetivo) extra.DATA_TERMINO_EFETIVO = agora();
		if (!statusEscolhido || !(await statusEncerra(statusEscolhido, transaction))) {
			const { status_encerra: statusParametro } = await parametrosCrm(empresa, transaction);
			if (statusParametro) extra.STATUS_OPORTUNIDADE_ID = statusParametro;
		}
	} else if (estavaEncerrada) {
		extra.DATA_TERMINO_EFETIVO = '0000-00-00 00:00:00';
		if (!statusEscolhido && atual.status_encerra === 'S') extra.STATUS_OPORTUNIDADE_ID = await primeiroStatusAberto(transaction);
	}
	return extra;
}

async function statusEncerra(status, transaction) {
	const [s] = await consultar(`SELECT SITUACAO_INTERNA s FROM ${PRI}.status_oportunidade_crm WHERE ID = :status`, { status: Number(status) || 0 }, transaction);
	return !!s && Number(s.s) === 1;
}

/**
 * Produtos enviados: [{ produto, tabela, unidade (código da unidade do produto), quantidade, valor_unitario,
 * valor_desconto }] (o percentual é recalculado). Devolve { lista, problemas }.
 */
async function validarProdutos(entrada) {
	const problemas = [];
	const lista = [];
	if (!Array.isArray(entrada)) return { lista, problemas: ['Informe a lista de produtos.'] };
	const vistos = new Set();
	for (const [i, p] of entrada.entries()) {
		const linha = `Produto ${i + 1}`;
		const produto = Number(p && p.produto) || 0;
		if (!produto) { problemas.push(`${linha}: escolha o produto.`); continue; }
		if (vistos.has(produto)) problemas.push(`${linha}: o produto ${produto} já está na lista.`);
		vistos.add(produto);
		const quantidade = Number(p.quantidade);
		const unitario = Number(p.valor_unitario);
		const desconto = p.valor_desconto === undefined || p.valor_desconto === null || p.valor_desconto === '' ? 0 : Number(p.valor_desconto);
		const item = { linha, produto, tabela: Number(p.tabela) || 0, unidade: Number(p.unidade) || 0, quantidade, unitario: arred(unitario), desconto: arred(desconto) };
		if (!item.tabela) problemas.push(`${linha}: escolha a tabela de preço.`);
		if (!item.unidade) problemas.push(`${linha}: escolha a unidade.`);
		if (!Number.isFinite(quantidade) || quantidade <= 0) problemas.push(`${linha}: a quantidade precisa ser maior que zero.`);
		else if (quantidade > QTDE_MAXIMA) problemas.push(`${linha}: a quantidade deve ser de até ${qtd(QTDE_MAXIMA)}.`);
		if (!Number.isFinite(unitario) || unitario < 0) problemas.push(`${linha}: o valor unitário não pode ser negativo.`);
		else if (unitario > VALOR_MAXIMO) problemas.push(`${linha}: o valor unitário deve ser de até R$ ${moeda(VALOR_MAXIMO)}.`);
		if (!Number.isFinite(desconto) || desconto < 0) problemas.push(`${linha}: o desconto não pode ser negativo.`);
		const bruto = arred((Number(quantidade) || 0) * (Number(unitario) || 0));
		if (Number.isFinite(desconto) && desconto > bruto) problemas.push(`${linha}: o desconto não pode ser maior que o valor do item.`);
		else if (Number.isFinite(quantidade) && Number.isFinite(unitario) && arred(bruto - desconto) <= 0) problemas.push(`${linha}: o total do item precisa ser maior que zero.`);
		item.perc = bruto > 0 ? Math.min(arred((item.desconto / bruto) * 100), 100) : 0;
		lista.push(item);
	}
	if (lista.length) {
		const codigos = [...vistos];
		const produtos = new Map((await consultar(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${PUB}.cad_prod WHERE CODIGO IN (:codigos)`, { codigos })).map((x) => [Number(x.c), x.d]));
		const unidades = await consultar(`SELECT CODIGO c, PRODUTO p, IF(COALESCE(FRACIONAVEL, 'S') = 'N', 'N', 'S') f FROM ${PUB}.unid_prod WHERE PRODUTO IN (:codigos)`, { codigos });
		const porUnidade = new Map(unidades.map((u) => [Number(u.c), u]));
		const tabelas = [...new Set(lista.map((l) => l.tabela).filter(Boolean))];
		const existentes = tabelas.length ? new Set((await consultar(`SELECT CODIGO c FROM ${PUB}.tab_precos WHERE CODIGO IN (:tabelas)`, { tabelas })).map((t) => Number(t.c))) : new Set();
		for (const item of lista) {
			if (!produtos.has(item.produto)) { problemas.push(`${item.linha}: o produto ${item.produto} não existe.`); continue; }
			if (item.tabela && !existentes.has(item.tabela)) problemas.push(`${item.linha}: a tabela de preço ${item.tabela} não existe.`);
			const u = porUnidade.get(item.unidade);
			if (item.unidade && (!u || Number(u.p) !== item.produto)) problemas.push(`${item.linha}: a unidade escolhida não é do produto ${item.produto}.`);
			else if (u && u.f === 'N' && Number.isFinite(item.quantidade) && !Number.isInteger(item.quantidade)) problemas.push(`${item.linha}: a unidade do produto ${item.produto} não aceita quantidade fracionada.`);
		}
	}
	return { lista, problemas };
}

/** Serviços enviados: [{ servico, valor_unitario, valor_desconto }]. */
async function validarServicos(entrada) {
	const problemas = [];
	const lista = [];
	if (!Array.isArray(entrada)) return { lista, problemas: ['Informe a lista de serviços.'] };
	const vistos = new Set();
	for (const [i, s] of entrada.entries()) {
		const linha = `Serviço ${i + 1}`;
		const servico = Number(s && s.servico) || 0;
		if (!servico) { problemas.push(`${linha}: escolha o serviço.`); continue; }
		if (vistos.has(servico)) problemas.push(`${linha}: o serviço ${servico} já está na lista.`);
		vistos.add(servico);
		const unitario = Number(s.valor_unitario);
		const desconto = s.valor_desconto === undefined || s.valor_desconto === null || s.valor_desconto === '' ? 0 : Number(s.valor_desconto);
		if (!Number.isFinite(unitario) || unitario < 0) problemas.push(`${linha}: o valor não pode ser negativo.`);
		else if (unitario > VALOR_MAXIMO) problemas.push(`${linha}: o valor deve ser de até R$ ${moeda(VALOR_MAXIMO)}.`);
		if (!Number.isFinite(desconto) || desconto < 0) problemas.push(`${linha}: o desconto não pode ser negativo.`);
		else if (Number.isFinite(unitario) && desconto > unitario) problemas.push(`${linha}: o desconto não pode ser maior que o valor do serviço.`);
		else if (Number.isFinite(unitario) && arred(unitario - desconto) <= 0) problemas.push(`${linha}: o total do serviço precisa ser maior que zero.`);
		const item = { linha, servico, unitario: arred(unitario), desconto: arred(desconto) };
		item.perc = item.unitario > 0 ? Math.min(arred((item.desconto / item.unitario) * 100), 100) : 0;
		lista.push(item);
	}
	if (lista.length) {
		const existentes = new Set((await consultar(`SELECT CODIGO c FROM ${PUB}.cad_serv WHERE CODIGO IN (:codigos)`, { codigos: [...vistos] })).map((x) => Number(x.c)));
		for (const item of lista) if (!existentes.has(item.servico)) problemas.push(`${item.linha}: o serviço ${item.servico} não existe.`);
	}
	return { lista, problemas };
}

/** Grava os produtos: os que ficam são alterados (guardam a data de inclusão), os novos entram e os retirados saem. */
async function sincronizarProdutos(opId, lista, transaction) {
	const atuais = await consultar(`SELECT ID_REGISTRO id, LIG_ID_PRODUTO produto FROM ${PRI}.crm_oportunidade_produto WHERE LIG_ID_OPORTUNIDADE = :op ORDER BY ID_REGISTRO FOR UPDATE`, { op: opId }, transaction);
	const porProduto = new Map();
	const sobram = [];
	for (const a of atuais) {
		if (porProduto.has(Number(a.produto))) sobram.push(a.id);
		else porProduto.set(Number(a.produto), a);
	}
	for (const item of lista) {
		const valores = { tabela: item.tabela, unidade: item.unidade, quantidade: item.quantidade, unitario: item.unitario, perc: item.perc, desconto: item.desconto };
		const atual = porProduto.get(item.produto);
		if (atual) {
			porProduto.delete(item.produto);
			await executar(`UPDATE ${PRI}.crm_oportunidade_produto SET LIG_ID_TABELAPRECO = :tabela, LIG_ID_UNIDMEDIDA = :unidade, QUANTIDADE = :quantidade,
				VALOR_UNITARIO = :unitario, PERC_DESCONTO = :perc, VALOR_DESCONTO = :desconto WHERE ID_REGISTRO = :id`, { ...valores, id: atual.id }, transaction);
		} else {
			await executar(`INSERT INTO ${PRI}.crm_oportunidade_produto (LIG_ID_OPORTUNIDADE, LIG_ID_PRODUTO, LIG_ID_TABELAPRECO, LIG_ID_UNIDMEDIDA, QUANTIDADE,
				VALOR_UNITARIO, PERC_DESCONTO, VALOR_DESCONTO, DATA_CADASTRO) VALUES (:op, :produto, :tabela, :unidade, :quantidade, :unitario, :perc, :desconto, CURDATE())`,
			{ ...valores, op: opId, produto: item.produto }, transaction);
		}
	}
	const retirar = [...sobram, ...[...porProduto.values()].map((a) => a.id)];
	if (retirar.length) await executar(`DELETE FROM ${PRI}.crm_oportunidade_produto WHERE ID_REGISTRO IN (${retirar.map(Number).join(',')})`, {}, transaction);
}

async function sincronizarServicos(opId, lista, transaction) {
	const atuais = await consultar(`SELECT ID_REGISTRO id, LIG_ID_SERVICO servico FROM ${PRI}.crm_oportunidade_servico WHERE LIG_ID_OPORTUNIDADE = :op ORDER BY ID_REGISTRO FOR UPDATE`, { op: opId }, transaction);
	const porServico = new Map();
	const sobram = [];
	for (const a of atuais) {
		if (porServico.has(Number(a.servico))) sobram.push(a.id);
		else porServico.set(Number(a.servico), a);
	}
	for (const item of lista) {
		const valores = { unitario: item.unitario, perc: item.perc, desconto: item.desconto };
		const atual = porServico.get(item.servico);
		if (atual) {
			porServico.delete(item.servico);
			await executar(`UPDATE ${PRI}.crm_oportunidade_servico SET VALOR_UNITARIO = :unitario, PERC_DESCONTO = :perc, VALOR_DESCONTO = :desconto WHERE ID_REGISTRO = :id`,
				{ ...valores, id: atual.id }, transaction);
		} else {
			await executar(`INSERT INTO ${PRI}.crm_oportunidade_servico (LIG_ID_OPORTUNIDADE, LIG_ID_SERVICO, VALOR_UNITARIO, PERC_DESCONTO, VALOR_DESCONTO, DATA_CADASTRO)
				VALUES (:op, :servico, :unitario, :perc, :desconto, CURDATE())`, { ...valores, op: opId, servico: item.servico }, transaction);
		}
	}
	const retirar = [...sobram, ...[...porServico.values()].map((a) => a.id)];
	if (retirar.length) await executar(`DELETE FROM ${PRI}.crm_oportunidade_servico WHERE ID_REGISTRO IN (${retirar.map(Number).join(',')})`, {}, transaction);
}

/** Valida as listas enviadas (só as que vieram). */
async function validarListas(body) {
	const r = { produtos: null, servicos: null, concorrentes: null, problemas: [] };
	if (body.produtos !== undefined) { const v = await validarProdutos(body.produtos); r.produtos = v.lista; r.problemas.push(...v.problemas); }
	if (body.servicos !== undefined) { const v = await validarServicos(body.servicos); r.servicos = v.lista; r.problemas.push(...v.problemas); }
	if (body.concorrentes !== undefined) { const v = await concorrentes.validar(body.concorrentes); r.concorrentes = v.lista; r.problemas.push(...v.problemas); }
	return r;
}

async function gravarListas(opId, listas, transaction) {
	if (listas.produtos) await sincronizarProdutos(opId, listas.produtos, transaction);
	if (listas.servicos) await sincronizarServicos(opId, listas.servicos, transaction);
	if (listas.concorrentes) await concorrentes.sincronizar(opId, listas.concorrentes, transaction);
}

const responder422 = (res, problemas) => res.status(422).json({ message: problemas.join('<br>'), erros: problemas });

/**
 * POST /crm_oportunidade — { cliente, colaborador, responsavel, estrategia, fase, evento, status, probabilidade,
 * data_inicio, data_termino, descricao, observacao, produtos: [...], servicos: [...], concorrentes: [...], lead_origem }.
 * Com lead_origem (lead convertido), as tarefas abertas do lead passam para a oportunidade.
 */
async function create(req, res) {
	if (await semPermissao(req, res, '02')) return;
	try {
		const body = req.body || {};
		const m = await montar(req, body, null);
		if (m.negado) return res.status(403).json({ message: m.negado });
		const listas = await validarListas(body);
		const problemas = [...m.problemas, ...listas.problemas];
		if (problemas.length) return responder422(res, problemas);

		const id = await principal.transaction(async (transaction) => {
			const extra = await efeitoDaFase({ atual: null, fase: m.colunas.LIG_ID_FASE, fases: m.fasesEstrategia, empresa: m.empresaEstrategia, statusEscolhido: m.statusVeio ? m.colunas.STATUS_OPORTUNIDADE_ID : null, transaction });
			const colunas = { ...m.colunas, ...extra };
			const nomes = Object.keys(colunas);
			const [novo] = await principal.query(`INSERT INTO ${PRI}.crm_oportunidade (${nomes.join(', ')}, DATA_CADASTRO) VALUES (${nomes.map((n) => `:${n}`).join(', ')}, CURDATE())`,
				{ replacements: colunas, type: QueryTypes.INSERT, transaction });
			await gravarListas(novo, listas, transaction);
			await registrarNoDesktop(req, novo, mensagensDesktop(null), transaction);
			// As tarefas abertas do lead de origem passam para a oportunidade (as concluídas ficam no lead)
			if (m.leadOrigem) await tarefasCrm.transferirAbertas(m.leadOrigem, novo, transaction);
			return novo;
		});
		const depois = await lerRegistro(req, id);
		await auditoria.registrar(req, { tabela: 'crm_oportunidade', entidade: 'Oportunidade', rotulos: ROTULOS, registroId: id, acao: 'I', depois: paraLog(depois), descricao: depois.descricao });
		res.status(201).json(semInternos(depois));
	} catch (erro) {
		console.error('Erro ao cadastrar a oportunidade do CRM:', erro);
		res.status(500).json({ message: 'Erro ao cadastrar a oportunidade.' });
	}
}

/** PUT /crm_oportunidade/:id — os mesmos campos do POST; só os enviados mudam (listas enviadas substituem as gravadas). */
async function update(req, res) {
	if (await semPermissao(req, res, '03')) return;
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await lerRegistro(req, id);
		if (!atual) return res.status(404).json({ message: 'Oportunidade não encontrada.' });
		const bloqueio = await regras.alteracaoBloqueada(id);
		if (bloqueio) return res.status(409).json({ message: bloqueio });

		const body = req.body || {};
		const m = await montar(req, body, atual);
		if (m.negado) return res.status(403).json({ message: m.negado });
		const listas = await validarListas(body);
		const problemas = [...m.problemas, ...listas.problemas];
		if (problemas.length) return responder422(res, problemas);

		await principal.transaction(async (transaction) => {
			const fase = m.colunas.LIG_ID_FASE !== undefined ? m.colunas.LIG_ID_FASE : null;
			const extra = fase ? await efeitoDaFase({ atual, fase, fases: m.fasesEstrategia, empresa: m.empresaEstrategia, statusEscolhido: m.colunas.STATUS_OPORTUNIDADE_ID, transaction }) : {};
			const colunas = { ...m.colunas, ...extra };
			const nomes = Object.keys(colunas);
			await executar(`UPDATE ${PRI}.crm_oportunidade SET ${nomes.map((n) => `${n} = :${n}`).concat('DATA_ALTERACAO = CURDATE()').join(', ')} WHERE ID_OPORTUNIDADE = :id_registro`,
				{ ...colunas, id_registro: id }, transaction);
			await gravarListas(id, listas, transaction);
			const depois = await lerRegistro(req, id, transaction);
			await registrarNoDesktop(req, id, mensagensDesktop(atual, depois), transaction);
		});
		const depois = await lerRegistro(req, id);
		await auditoria.registrar(req, { tabela: 'crm_oportunidade', entidade: 'Oportunidade', rotulos: ROTULOS, registroId: id, acao: 'A', antes: paraLog(atual), depois: paraLog(depois), descricao: depois.descricao });
		res.json(semInternos(depois));
	} catch (erro) {
		console.error('Erro ao alterar a oportunidade do CRM:', erro);
		res.status(500).json({ message: 'Erro ao alterar a oportunidade.' });
	}
}

/**
 * PUT /crm_oportunidade/:id/fase — { fase }: muda a fase pela prévia (190.03). Vale mesmo com o parâmetro que impede
 * alterar a oportunidade depois do pedido (como a tela Detalhes do desktop).
 */
async function mudarFase(req, res) {
	if (await semPermissao(req, res, '03')) return;
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await lerRegistro(req, id);
		if (!atual) return res.status(404).json({ message: 'Oportunidade não encontrada.' });
		const fase = Number((req.body || {}).fase) || 0;
		if (!atual.estrategia) return responder422(res, ['A oportunidade não tem estratégia: escolha a estratégia no cadastro.']);
		if (!atual.fases.some((f) => f.fase === fase)) return responder422(res, ['A fase escolhida não faz parte da estratégia da oportunidade.']);
		if (fase === Number(atual.fase)) return res.json(semInternos(atual));

		await principal.transaction(async (transaction) => {
			const extra = await efeitoDaFase({ atual, fase, fases: atual.fases, empresa: Number(atual.empresa) || 0, statusEscolhido: null, transaction });
			const colunas = { LIG_ID_FASE: fase, ...extra };
			const nomes = Object.keys(colunas);
			await executar(`UPDATE ${PRI}.crm_oportunidade SET ${nomes.map((n) => `${n} = :${n}`).concat('DATA_ALTERACAO = CURDATE()').join(', ')} WHERE ID_OPORTUNIDADE = :id_registro`,
				{ ...colunas, id_registro: id }, transaction);
			const depois = await lerCabecalho(req, id, transaction);
			await registrarNoDesktop(req, id, mensagensDesktop(atual, { ...atual, ...depois, produtos: null, servicos: null }), transaction);
		});
		const depois = await lerRegistro(req, id);
		await auditoria.registrar(req, { tabela: 'crm_oportunidade', entidade: 'Oportunidade', rotulos: ROTULOS, registroId: id, acao: 'A', antes: paraLog(atual), depois: paraLog(depois), descricao: depois.descricao });
		res.json(semInternos(depois));
	} catch (erro) {
		console.error('Erro ao mudar a fase da oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao mudar a fase da oportunidade.' });
	}
}

const USOS = () => [
	{ nome: 'orçamento(s)/pedido(s) gerado(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI}.cad_orca WHERE CRM = :codigo` },
	{ nome: 'tarefa(s) do CRM', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_tarefa WHERE RELATIVO = 'OPORTUNIDADE' AND LIG_ID_RELATIVO = :codigo` },
	{ nome: 'chamada(s) do CRM', sql: `SELECT COUNT(*) qtd FROM ${PRI}.crm_chamada WHERE RELATIVO = 'OPORTUNIDADE' AND LIG_ID_RELATIVO = :codigo` },
	{ nome: 'registro(s) de contato', sql: `SELECT COUNT(*) qtd FROM ${PRI}.reg_cont WHERE OPORTUNIDADE = :codigo` },
];

/**
 * DELETE /crm_oportunidade/:ids — tudo ou nada: com alguma em uso, nenhuma é excluída (409 com os vínculos). Produtos,
 * serviços, concorrentes e notas saem junto.
 */
async function remover(req, res) {
	if (await semPermissao(req, res, '04')) return;
	const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
	if (!ids.length) return res.status(422).json({ message: 'Informe as oportunidades a excluir.' });
	try {
		const registros = [];
		const emUsoLista = [];
		for (const id of ids) {
			const registro = await lerRegistro(req, id);
			if (!registro) continue;
			registros.push(registro);
			const usos = await emUso(USOS(), { codigo: id });
			if (usos.length) emUsoLista.push(`${id} - ${registro.descricao.slice(0, 80)}: ${usos.join(', ')}`);
		}
		if (!registros.length) return res.status(404).json({ message: 'Oportunidade(s) não encontrada(s).' });
		if (emUsoLista.length) {
			return res.status(409).json({
				message: `Nenhuma oportunidade foi excluída: há oportunidades com orçamentos, tarefas ou contatos ligados, que devem ser encerradas (mude para uma fase que encerra a estratégia) em vez de excluídas.<br>${emUsoLista.join('<br>')}`,
				erros: emUsoLista,
			});
		}
		const lista = registros.map((r) => Number(r.codigo));
		// Tarefas da oportunidade (Minhas tarefas) saem junto, depois de o usuário confirmar a quantidade (?tarefas=1)
		const qtdTarefas = await tarefasCrm.contar(lista);
		if (qtdTarefas && String((req.query || {}).tarefas) !== '1') {
			return res.status(409).json({
				codigo: 'confirmar_tarefas', quantidade: qtdTarefas,
				message: `${qtdTarefas === 1 ? 'Há 1 tarefa ligada' : `Há ${qtdTarefas} tarefas ligadas`} ${lista.length === 1 ? 'a esta oportunidade' : 'a estas oportunidades'}. Ao excluir, ${qtdTarefas === 1 ? 'ela também será excluída' : 'elas também serão excluídas'}, com os comentários e anexos.`,
			});
		}
		let tarefas = { quantidade: 0, concluir: async () => {} };
		await principal.transaction(async (transaction) => {
			tarefas = await tarefasCrm.excluir(req, lista, transaction);
			await executar(`DELETE FROM ${PRI}.crm_oportunidade_auditoria WHERE LIG_ID_OPORTUNIDADE IN (:lista)`, { lista }, transaction);
			await executar(`DELETE FROM ${PRI}.crm_oportunidade_concorrencia WHERE LIG_ID_OPORTUNIDADE IN (:lista)`, { lista }, transaction);
			await executar(`DELETE FROM ${PRI}.crm_oportunidade_produto WHERE LIG_ID_OPORTUNIDADE IN (:lista)`, { lista }, transaction);
			await executar(`DELETE FROM ${PRI}.crm_oportunidade_servico WHERE LIG_ID_OPORTUNIDADE IN (:lista)`, { lista }, transaction);
			await executar(`DELETE FROM ${PRI}.crm_oportunidade WHERE ID_OPORTUNIDADE IN (:lista)`, { lista }, transaction);
		});
		await tarefas.concluir();
		for (const antes of registros) {
			await auditoria.registrar(req, { tabela: 'crm_oportunidade', entidade: 'Oportunidade', rotulos: ROTULOS, registroId: antes.codigo, acao: 'E', antes: paraLog(antes), descricao: antes.descricao });
		}
		const comTarefas = tarefas.quantidade ? ` ${tarefas.quantidade === 1 ? '1 tarefa excluída junto.' : `${tarefas.quantidade} tarefas excluídas junto.`}` : '';
		res.json({ message: (registros.length === 1 ? 'Oportunidade excluída.' : `${registros.length} oportunidades excluídas.`) + comTarefas, tarefas: tarefas.quantidade });
	} catch (erro) {
		console.error('Erro ao excluir a oportunidade do CRM:', erro);
		res.status(500).json({ message: 'Erro ao excluir as oportunidades.' });
	}
}

/* ---------- prévia, opções e preços ---------- */

/**
 * GET /crm_oportunidade/:id/resumo — o que a prévia da listagem mostra. Fases, concorrentes e notas (a tela Detalhes do
 * desktop) exigem a 190.06: sem ela, o bloco volta `bloqueado` com o caminho da liberação.
 */
async function resumo(req, res) {
	try {
		const r = await lerRegistro(req, helper.verificarDecodificarPk(req.params.id));
		if (!r) return res.status(404).json({ message: 'Oportunidade não encontrada.' });
		const detalhes = await pode(req, '06')
			? { fases: r.fases, concorrentes: r.concorrentes, notas: await notasDa(r.codigo, 5) }
			: { bloqueado: mensagemPermissao('06') };
		const { produtos, servicos, fases, concorrentes: lista, ...cabecalho } = semInternos(r);
		res.json({
			...cabecalho, qtd_produtos: produtos.length, qtd_servicos: servicos.length,
			produtos: produtos.slice(0, 5), servicos: servicos.slice(0, 5), detalhes,
		});
	} catch (erro) {
		console.error('Erro ao montar o resumo da oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao carregar o resumo da oportunidade.' });
	}
}

/**
 * GET /crm_oportunidade/opcoes — listas do formulário e dos filtros (estratégias com as fases, status, eventos,
 * probabilidades, tipos de nota), padrões por empresa (evento) e o que o usuário pode fazer com colaborador e responsável.
 */
async function opcoes(req, res) {
	try {
		const [l, tipos, podeColaborador, podeResponsavel, podeResponsavelProprio] = await Promise.all([
			filtros.listas(req), tiposNota(), pode(req, '08'), pode(req, '09'), pode(req, '10'),
		]);
		const ids = l.estrategias.map((e) => Number(e.valor));
		const fases = ids.length ? await consultar(`SELECT f.LIG_ID_ESTRATEGIA estrategia, f.LIG_ID_FASE fase, TRIM(st.DESCRICAO) descricao, COALESCE(st.COR, 0) cor,
				IF(UPPER(COALESCE(st.ENCERRA_ESTRATEGIA, 'False')) = 'TRUE', 'S', 'N') encerra
			FROM ${PRI}.crm_estrategia_fase f LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = f.LIG_ID_FASE
			WHERE f.LIG_ID_ESTRATEGIA IN (:ids) ORDER BY f.LIG_ID_ESTRATEGIA, f.PRIORIDADE, f.ID_REGISTRO`, { ids }) : [];
		const parametros = await consultar(`SELECT EMPRESA_ID empresa, evento_padrao evento, STATUS_ENCERRA_TAREFA status_encerra FROM ${PRI}.crm_parametros`).catch(() => []);
		const usuario = Number(req.userId) || 0;
		const [eu] = usuario ? await consultar(`SELECT CODIGO codigo, ${filtros.nomeVend('v')} nome FROM ${PUB}.cad_vend v WHERE CODIGO = :usuario`, { usuario }) : [];
		res.json({
			estrategias: l.estrategias.map((e) => ({
				codigo: Number(e.valor), texto: e.texto, ativo: e.ativo, empresa: Number(e.empresa) || 0,
				fases: fases.filter((f) => Number(f.estrategia) === Number(e.valor)).map((f) => ({ fase: Number(f.fase), descricao: f.descricao, cor: Number(f.cor) || 0, encerra: f.encerra })),
			})),
			fases: l.fases, status: l.status.map((s) => ({ codigo: Number(s.valor), texto: s.texto, encerra: Number(s.encerra) === 1 ? 'S' : 'N', cor: Number(s.cor) || 0 })),
			eventos: l.eventos.map((e) => ({ codigo: Number(e.valor), texto: e.texto, ativo: e.ativo })),
			colaboradores: l.colaboradores, probabilidades: filtros.PROBABILIDADES, tipos_nota: tipos,
			parametros_empresa: parametros.map((p) => ({ empresa: Number(p.empresa), evento: Number(p.evento) || null, status_encerra: Number(p.status_encerra) || null })),
			status_padrao: await primeiroStatusAberto(),
			usuario: eu ? { codigo: Number(eu.codigo), nome: eu.nome } : null,
			pode: { colaborador: podeColaborador, responsavel: podeResponsavel, responsavel_proprio: podeResponsavelProprio },
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções da oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao carregar as listas da oportunidade.' });
	}
}

/**
 * GET /crm_oportunidade/tabelas?cliente=&colaborador= — tabelas de preço para os produtos, como o desktop: as do cliente
 * (tabprecos_cliente, a padrão primeiro); sem elas, as do colaborador (tabprecos_vendedor); sem nenhuma, todas.
 */
async function tabelas(req, res) {
	try {
		const q = req.query || {};
		const cliente = Number(q.cliente) || 0;
		const colaborador = Number(q.colaborador) || 0;
		const ligadas = async (tabela, coluna, codigo) => (codigo ? consultar(`SELECT a.COD_TABELA codigo, TRIM(COALESCE(b.DESCRICAO, '')) descricao, IF(a.PADRAO = 'S', 'S', 'N') padrao
			FROM ${PUB}.${tabela} a JOIN ${PUB}.tab_precos b ON b.CODIGO = a.COD_TABELA WHERE a.${coluna} = :codigo ORDER BY a.PADRAO = 'S' DESC, b.DESCRICAO`, { codigo }).catch(() => []) : []);
		let origem = 'cliente';
		let lista = await ligadas('tabprecos_cliente', 'CLIENTE', cliente);
		if (!lista.length) { origem = 'colaborador'; lista = await ligadas('tabprecos_vendedor', 'VENDEDOR', colaborador); }
		if (!lista.length) {
			origem = 'todas';
			lista = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, 'N' padrao FROM ${PUB}.tab_precos ORDER BY DESCRICAO`);
		}
		const padrao = (lista.find((t) => t.padrao === 'S') || lista[0] || {}).codigo || null;
		res.json({ origem, padrao: padrao ? Number(padrao) : null, tabelas: lista.map((t) => ({ codigo: Number(t.codigo), descricao: t.descricao })) });
	} catch (erro) {
		console.error('Erro ao carregar as tabelas de preço da oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao carregar as tabelas de preço.' });
	}
}

/**
 * POST /crm_oportunidade/precos — { cliente, produtos: [{ produto, tabela, unidade? }], servicos: [{ servico }] }: preço
 * de cada item pelo serviço de preço de Vendas (services/precos/venda.js: tabela, índice, fator da unidade e fator e
 * acréscimo do cliente), com as unidades do produto. Só lê.
 */
async function precos(req, res) {
	try {
		const body = req.body || {};
		const produtos = (Array.isArray(body.produtos) ? body.produtos : []).slice(0, 200).map((p) => ({ produto: Number(p.produto) || 0, tabela: Number(p.tabela) || 0, unidade: Number(p.unidade) || 0 })).filter((p) => p.produto);
		const servicos = (Array.isArray(body.servicos) ? body.servicos : []).slice(0, 200).map((s) => ({ servico: Number(s.servico) || 0 })).filter((s) => s.servico);
		const codigos = [...new Set(produtos.map((p) => p.produto))];
		const unidades = codigos.length ? await consultar(`SELECT CODIGO codigo, PRODUTO produto, ITEM item, TRIM(SIGLA) sigla, TRIM(DESCRICAO) descricao, FATOR_VAL fator,
				IF(COALESCE(FRACIONAVEL, 'S') = 'N', 'N', 'S') fracionavel, IF(PADR_SAI = 'S', 'S', 'N') padrao_saida
			FROM ${PUB}.unid_prod WHERE PRODUTO IN (:codigos) ORDER BY PRODUTO, ITEM`, { codigos }) : [];
		const doProduto = (codigo) => unidades.filter((u) => Number(u.produto) === codigo);
		const itemDa = (p) => {
			const lista = doProduto(p.produto);
			const u = (p.unidade && lista.find((x) => Number(x.codigo) === p.unidade)) || lista.find((x) => x.padrao_saida === 'S') || lista[0];
			return u || null;
		};
		const ctx = await precoVenda.carregar({
			cliente: Number(body.cliente) || 0,
			produtos: produtos.map((p) => { const u = itemDa(p); return { produto: p.produto, tabela: p.tabela, itemUnid: u ? Number(u.item) : 0, fatorVal: u ? Number(u.fator) : 1 }; }),
			servicos,
		});
		res.json({
			produtos: produtos.map((p) => {
				const u = itemDa(p);
				const r = ctx.produto({ produto: p.produto, tabela: p.tabela, itemUnid: u ? Number(u.item) : 0, fatorVal: u ? Number(u.fator) : 1 });
				return {
					produto: p.produto, tabela: p.tabela, unidade: u ? Number(u.codigo) : null, sem_preco: !!r.sem_preco, valor_unitario: arred(r.unitario),
					unidades: doProduto(p.produto).map((x) => ({ codigo: Number(x.codigo), sigla: x.sigla, descricao: x.descricao, fator: Number(x.fator) || 1, fracionavel: x.fracionavel, padrao: x.padrao_saida })),
				};
			}),
			servicos: servicos.map((s) => ({ servico: s.servico, valor_unitario: arred(ctx.servico(s).unitario) })),
		});
	} catch (erro) {
		console.error('Erro ao calcular os preços da oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao buscar os preços.' });
	}
}

/* ---------- funil de vendas ---------- */

const CARTOES_POR_FASE = 60;
const CARTOES_MAXIMO = 3000;

/**
 * GET /crm_oportunidade/funil (190.07) — estrategia (obrigatória) e os mesmos filtros da listagem (colaborador,
 * responsavel, status, probabilidade, situacao, data_campo + data_de/data_ate, texto, avancado; a fase é a coluna).
 * Uma coluna por fase da estratégia, na ordem das fases, com a quantidade e o valor de TODAS as oportunidades
 * filtradas da fase (os totais seguem todos os filtros, ao contrário do desktop) e até 60 cartões por fase, em ordem
 * da previsão de término. Oportunidades numa fase que saiu da estratégia vão para a coluna "Fora das fases".
 */
async function funil(req, res) {
	if (!(await pode(req, '07'))) return res.status(403).json({ message: mensagemPermissao('07') });
	const q = { ...(req.query || {}) };
	delete q.fase;
	delete q.ids;
	const estrategia = Number(q.estrategia) || 0;
	if (!estrategia) return responder422(res, ['Escolha a estratégia do funil.']);
	try {
		const [est] = await consultar(`SELECT est.ID_ESTRATEGIA id, TRIM(est.DESCRICAO) nome FROM ${PRI}.crm_estrategia est
			WHERE est.ID_ESTRATEGIA = :estrategia${await condicaoEmpresa(req)}`, { estrategia });
		if (!est) return res.status(404).json({ message: 'Estratégia não encontrada.' });
		const fases = await fasesDa(estrategia);
		const filtro = await condicoes(q, req);
		const grupos = await consultar(`SELECT COALESCE(o.LIG_ID_FASE, 0) fase, COUNT(*) quantidade, COALESCE(SUM(${filtros.TOTAL()}), 0) total
			FROM ${ORIGEM()} ${filtro.sql} GROUP BY COALESCE(o.LIG_ID_FASE, 0)`, filtro.repl);
		const linhas = await consultar(`SELECT ${CAMPOS()}, IF(${filtros.ENCERRADA} = 'N' AND o.DATA_TERMINO > '1900-01-01' AND o.DATA_TERMINO < CURDATE(), 'S', 'N') atrasada
			FROM ${ORIGEM()} ${filtro.sql}
			ORDER BY IF(o.DATA_TERMINO > '1900-01-01', 0, 1), o.DATA_TERMINO, o.ID_OPORTUNIDADE LIMIT ${CARTOES_MAXIMO}`, filtro.repl);
		const extras = await extrasDosCartoes(linhas.map((l) => Number(l.codigo)));
		const cartao = (l) => {
			const t = paraTela(l);
			return {
				codigo: Number(t.codigo), descricao: t.descricao, cliente: Number(t.cliente) || null, cliente_nome: t.cliente_apelido || t.cliente_nome,
				cliente_cidade: t.cliente_cidade, cliente_uf: t.cliente_uf, colaborador_nome: t.colaborador_nome, responsavel_nome: t.responsavel_nome,
				probabilidade: t.probabilidade, status: Number(t.status) || null, status_nome: t.status_nome, status_cor: Number(t.status_cor) || 0,
				data_inicio: t.data_inicio, data_termino: t.data_termino, total: t.total, encerrada: t.encerrada, atrasada: l.atrasada,
				...(extras[Number(t.codigo)] || {}),
			};
		};
		const daFase = (codigo) => linhas.filter((l) => (Number(l.fase) || 0) === codigo);
		const soma = (codigo) => grupos.find((g) => Number(g.fase) === codigo) || { quantidade: 0, total: 0 };
		const colunas = fases.map((f, i) => {
			const g = soma(f.fase);
			const lista = daFase(f.fase);
			return {
				fase: f.fase, nome: f.descricao, ordem: i + 1, cor: f.cor, encerra: f.encerra,
				quantidade: Number(g.quantidade), total: arred(g.total), cartoes: lista.slice(0, CARTOES_POR_FASE).map(cartao),
			};
		});
		const daEstrategia = new Set(fases.map((f) => f.fase));
		const fora = grupos.filter((g) => !daEstrategia.has(Number(g.fase)));
		if (fora.length) {
			const lista = linhas.filter((l) => !daEstrategia.has(Number(l.fase) || 0));
			colunas.push({
				fase: null, nome: 'Fora das fases', ordem: colunas.length + 1, cor: 0, encerra: 'N', fora: true,
				quantidade: fora.reduce((s, g) => s + Number(g.quantidade), 0), total: arred(fora.reduce((s, g) => s + Number(g.total), 0)),
				cartoes: lista.slice(0, CARTOES_POR_FASE).map(cartao),
			});
		}
		const quantidade = colunas.reduce((s, c) => s + c.quantidade, 0);
		const total = arred(colunas.reduce((s, c) => s + c.total, 0));
		res.json({ estrategia: { codigo: Number(est.id), nome: est.nome }, quantidade, total, cartoes_por_fase: CARTOES_POR_FASE, colunas });
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao montar o funil de vendas:', erro);
		res.status(500).json({ message: 'Erro ao carregar o funil de vendas.' });
	}
}

/** Complemento dos cartões (tarefas abertas e atrasadas), quando as tarefas do CRM estão disponíveis. */
async function extrasDosCartoes(ids) {
	if (!ids.length || !tarefasCrm || !tarefasCrm.resumoDeVarias) return {};
	try { return await tarefasCrm.resumoDeVarias(ids); } catch (e) { return {}; }
}

/* ---------- relatório ---------- */

const LIMITE_RELATORIO = 3000;

/** Produtos, serviços e pedidos de várias oportunidades de uma vez (relatório), agrupados pelo código. */
async function itensDoRelatorio(req, ids, { produtos, servicos, pedidos }) {
	const vazio = () => Object.fromEntries(ids.map((id) => [id, []]));
	const resultado = { produtos: vazio(), servicos: vazio(), pedidos: vazio() };
	if (!ids.length) return resultado;
	const lista = ids.join(',');
	const juntar = (destino, linhas) => linhas.forEach((l) => destino[l.oportunidade] && destino[l.oportunidade].push(l));
	if (produtos) {
		juntar(resultado.produtos, (await consultar(`SELECT p.LIG_ID_OPORTUNIDADE oportunidade, p.LIG_ID_PRODUTO produto, TRIM(pr.DESCRICAO) descricao,
				TRIM(u.SIGLA) unidade, p.QUANTIDADE quantidade, p.VALOR_UNITARIO valor_unitario, p.VALOR_DESCONTO valor_desconto,
				ROUND((p.QUANTIDADE * p.VALOR_UNITARIO) - p.VALOR_DESCONTO, 2) total
			FROM ${PRI}.crm_oportunidade_produto p
			LEFT JOIN ${PUB}.cad_prod pr ON pr.CODIGO = p.LIG_ID_PRODUTO
			LEFT JOIN ${PUB}.unid_prod u ON u.CODIGO = p.LIG_ID_UNIDMEDIDA
			WHERE p.LIG_ID_OPORTUNIDADE IN (${lista}) ORDER BY p.LIG_ID_OPORTUNIDADE, p.ID_REGISTRO`))
			.map((p) => ({ ...p, quantidade: Number(p.quantidade), valor_unitario: Number(p.valor_unitario), valor_desconto: Number(p.valor_desconto), total: Number(p.total) })));
	}
	if (servicos) {
		juntar(resultado.servicos, (await consultar(`SELECT s.LIG_ID_OPORTUNIDADE oportunidade, s.LIG_ID_SERVICO servico, TRIM(sv.APLICACAO) descricao,
				s.VALOR_UNITARIO valor_unitario, s.VALOR_DESCONTO valor_desconto, ROUND(s.VALOR_UNITARIO - s.VALOR_DESCONTO, 2) total
			FROM ${PRI}.crm_oportunidade_servico s LEFT JOIN ${PUB}.cad_serv sv ON sv.CODIGO = s.LIG_ID_SERVICO
			WHERE s.LIG_ID_OPORTUNIDADE IN (${lista}) ORDER BY s.LIG_ID_OPORTUNIDADE, s.ID_REGISTRO`))
			.map((s) => ({ ...s, valor_unitario: Number(s.valor_unitario), valor_desconto: Number(s.valor_desconto), total: Number(s.total) })));
	}
	if (pedidos) {
		const { SITUACOES } = require('../vendas/pedido_venda');
		juntar(resultado.pedidos, (await consultar(`SELECT c.CRM oportunidade, c.CODIGO codigo, c.TIPO tipo, c.SITUACAO situacao,
				DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data_cadastro, c.TOTAL_GERAL total
			FROM ${PRI}.cad_orca c WHERE c.CRM IN (${lista})${await filiais.condicao(req, 'c.FILIAL')} ORDER BY c.CRM, c.CODIGO`))
			.map((p) => ({ ...p, tipo_texto: regras.TIPOS_PEDIDO[Number(p.tipo)] || 'Orçamento', situacao_texto: (SITUACOES || {})[p.situacao] || p.situacao || '', total: Number(p.total) || 0 })));
	}
	return resultado;
}

/**
 * GET /crm_oportunidade/relatorio (190.11) — os filtros e a ordem da listagem + produtos=1, servicos=1, pedidos=1.
 * Devolve as oportunidades (até 3.000; acima disso 422 pedindo para restringir os filtros) com os itens pedidos.
 */
async function relatorio(req, res) {
	if (await semPermissao(req, res, 11)) return;
	const q = req.query || {};
	try {
		const filtro = await condicoes(q, req);
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${ORIGEM()} ${filtro.sql}`, filtro.repl);
		if (Number(total) > LIMITE_RELATORIO) {
			const mensagem = `O relatório aceita até ${LIMITE_RELATORIO.toLocaleString('pt-BR')} oportunidades por vez e os filtros trouxeram ${Number(total).toLocaleString('pt-BR')}. Restrinja os filtros (período, estratégia, colaborador...) e gere de novo.`;
			return res.status(422).json({ message: mensagem, erros: [mensagem] });
		}
		const data = (await consultar(`SELECT ${CAMPOS()} FROM ${ORIGEM()} ${filtro.sql} ORDER BY ${ordenacao(q, [])}`, filtro.repl)).map(paraTela);
		const sim = (v) => v === '1' || v === 'S' || v === true;
		const itens = await itensDoRelatorio(req, data.map((r) => Number(r.codigo)), { produtos: sim(q.produtos), servicos: sim(q.servicos), pedidos: sim(q.pedidos) });
		const totalGeral = arred(data.reduce((s, r) => s + r.total, 0));
		res.json({
			total: data.length,
			totais: { produtos: arred(data.reduce((s, r) => s + r.total_produtos, 0)), servicos: arred(data.reduce((s, r) => s + r.total_servicos, 0)), total: totalGeral },
			data: data.map((r) => ({ ...r, produtos: itens.produtos[r.codigo] || [], servicos: itens.servicos[r.codigo] || [], pedidos: itens.pedidos[r.codigo] || [] })),
		});
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao gerar o relatório de oportunidades do CRM:', erro);
		res.status(500).json({ message: 'Erro ao gerar o relatório de oportunidades.' });
	}
}

module.exports = {
	funil, relatorio,
	index, read, create, update, delete: remover, mudarFase, notas, incluirNota, resumo, opcoes, tabelas, precos, filtros: filtros.catalogo,
	// usados pelo painel do CRM (painel.js)
	condicoes, ORIGEM, fasesDa,
	// para os testes
	mensagensDesktop, efeitoDaFase, validarProdutos, validarServicos, ROTULOS,
};
