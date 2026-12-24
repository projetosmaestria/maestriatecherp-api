/*
 * Etiquetas do SAX Web (fase 1): modelos do configurador, catálogo de variáveis e gabaritos, geração do PDF a partir de
 * pedidos, faturamentos e caixas da separação, prévia, folha de calibração e histórico das emissões.
 * Contrato e formato do layout: docs/etiquetas/02_fase1_api.md. Rotas: routes/geral/etiquetas.js (/etiquetas).
 *
 * Permissões (as do desktop, decisão 15 da análise — nenhum código novo):
 *   085 Configurações de etiquetas: .01 Consultar (exportar a configuração em arquivo), .02 Novo (incluir, copiar e
 *       importar a configuração de outra base), .03 Alterar, .04 Excluir. A consulta dos modelos não é
 *       barrada (as telas de geração listam os modelos para escolher).
 *   Geração: pedido e caixa da separação com 322.01 (Etiquetas – Pedidos) ou 017.27 (Orçamentos › Etiquetas);
 *            faturamento com 112.01 (Etiquetas – Faturamentos) ou 033.11 (Gerenciador de faturamentos › Etiquetas);
 *            endereço do estoque com 1039.05 (Endereços › Relatórios e etiquetas; a tela de Endereços gera por
 *            POST /enderecamento/etiquetas, controllers/enderecamento/enderecamento.js);
 *            cliente da mala direta com 086.01 (Etiquetas – Clientes; a tela lista por GET /mala_direta/clientes);
 *            produto da mala direta com 023.01 (Etiquetas – Produtos; a tela lista por GET /mala_direta/produtos);
 *            ordem de serviço com 017.27 (Orçamentos › Etiquetas); título a receber com 151.01 (Etiquetas – Recebimentos);
 *            entrada, apontamento e ordem de produção com 400.08 (Operações › Imprimir etiquetas).
 *   Variáveis de custo com 009.11 (sem ela saem em branco, com aviso).
 */
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const publico = require('../../databases/sq_publico');
const Colaborador = require('../../models/vendas/colaborador');
const parametrosCliente = require('../../utils/parametros_cliente');
const gabaritos = require('../../services/etiquetas/gabaritos');
const variaveis = require('../../services/etiquetas/variaveis');
const layoutSvc = require('../../services/etiquetas/layout');
const modelos = require('../../services/etiquetas/modelos');
const geracao = require('../../services/etiquetas/geracao');
const expansao = require('../../services/etiquetas/expansao');
const dadosSvc = require('../../services/etiquetas/dados');
const transferencia = require('../../services/etiquetas/transferencia');
const { gerarPdf } = require('../../services/etiquetas/pdf');
const { ErroFiltro } = require('../../utils/filtro_avancado');
const etiquetaFiltros = require('./etiqueta_filtros');

const RAIZ = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba ';
const ABA_PADRAO = 'Venda e Faturamento';
const PERMISSOES = {
	'085.01': ['Configurações &gt; 085 - Configurações de etiquetas', 'Consultar (085.01)'],
	'085.02': ['Configurações &gt; 085 - Configurações de etiquetas', 'Novo (085.02)'],
	'085.03': ['Configurações &gt; 085 - Configurações de etiquetas', 'Alterar (085.03)'],
	'085.04': ['Configurações &gt; 085 - Configurações de etiquetas', 'Excluir (085.04)'],
	'322.01': ['Utilitários &gt; Etiquetas &gt; 322 - Pedidos', 'Acessar (322.01)'],
	'017.27': ['Venda &gt; 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço', 'Etiquetas (017.27)'],
	'112.01': ['Utilitários &gt; Etiquetas &gt; 112 - Faturamentos', 'Acessar (112.01)'],
	'033.11': ['Faturamento &gt; 033 - Gerenciador de faturamentos', 'Etiquetas (033.11)'],
	'009.11': ['Cadastros &gt; Produtos &gt; 009 - Cadastro', 'Visualizar custos (009.11)'],
	'1039.05': ['Estoque &gt; 1039 - Endereços', 'Relatórios e etiquetas (1039.05)'],
	'086.01': ['Utilitários &gt; Etiquetas &gt; 086 - Clientes', 'Acessar (086.01)'],
	'023.01': ['Utilitários &gt; Etiquetas &gt; 023 - Produtos', 'Acessar (023.01)'],
	'018.01': ['Utilitários &gt; Etiquetas &gt; 018 - Grades', 'Acessar (018.01)'],
	'349.01': ['Utilitários &gt; Etiquetas &gt; 349 - Série/Lotes', 'Acessar (349.01)'],
	'318.01': ['Utilitários &gt; Etiquetas &gt; 318 - Veículos', 'Acessar (318.01)'],
	'151.01': ['Utilitários &gt; Etiquetas &gt; 151 - Recebimentos', 'Acessar (151.01)', 'Financeiro'],
	'400.08': ['Cadastro &gt; 400 - Lista de Operações', 'Imprimir Etiquetas (400.08)', 'PPCP'],
};
const GERAR = { PEDIDO: ['322.01', '017.27'], CAIXA: ['322.01', '017.27'], FATURAMENTO: ['112.01', '033.11'], ENDERECO: ['1039.05'], CLIENTE: ['086.01'], PRODUTO: ['023.01'], GRADE: ['018.01'], SERIE_LOTE: ['349.01'], VEICULO: ['318.01'],
	ORDEM_SERVICO: ['017.27'], RECEBIMENTO: ['151.01'], ENTRADA: ['400.08'], APONTAMENTO: ['400.08'], ORDEM_PRODUCAO: ['400.08'] };
const LISTA_ORIGENS = Object.keys(GERAR).join(', ').replace(/, (\w+)$/, ' ou $1');
const CONFIGURAR = ['085.01', '085.02', '085.03'];

const caminho = (codigo) => `${RAIZ}${PERMISSOES[codigo][2] || ABA_PADRAO} &gt; ${PERMISSOES[codigo][0]} &gt; Marcar ${PERMISSOES[codigo][1]}`;
function semPermissao(res, acao, codigos) {
	const lista = [].concat(codigos);
	const caminhos = lista.map((c) => `<small>${caminho(c)}</small>`).join('<br><i>ou</i><br>');
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br>${caminhos}`,
		permissoes: lista,
	});
}
async function algumaPermissao(req, codigos) {
	for (const c of codigos) if (await helper.verificarPermissao(c, req.userId)) return true;
	return false;
}
const origemDe = (v) => String(v || '').toUpperCase();
const decodificar = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

function responderErro(res, erro) {
	if (erro && erro.status) return res.status(erro.status).json({ message: erro.message, ...(erro.faltam ? { faltam: erro.faltam } : {}), ...(erro.sem_volume ? { sem_volume: erro.sem_volume } : {}), ...(erro.bloqueadas ? { bloqueadas: erro.bloqueadas } : {}) });
	if (erro && erro.name === 'SequelizeUniqueConstraintError') return res.status(422).json({ message: 'Já existe um modelo com este nome nesta origem.' });
	console.error(erro);
	return res.status(500).json({ erro: (erro && erro.message) || String(erro) });
}

async function apelido(req) {
	try {
		const u = await Colaborador.findOne({ where: { codigo: req.userId }, attributes: ['apelido'] });
		return u ? String(u.apelido || '') : '';
	} catch (e) { return ''; }
}

// ------------------------------------------------------------------ auditoria
const LOG = {
	tabela: 'etiqueta_modelo',
	entidade: 'Modelo de etiqueta',
	rotulos: {
		nome: 'Nome', descricao: 'Descrição', origem: 'Origem', unidade: 'Quantidade de etiquetas', midia: 'Mídia', layout: 'Layout',
		ajuste_x: 'Ajuste horizontal (mm)', ajuste_y: 'Ajuste vertical (mm)', volumes_produto: 'Multiplicar pelos volumes do produto',
		filial: 'Empresa', padrao: 'Padrão', ativo: 'Ativo', copiado_de: 'Copiado do modelo', importado_de: 'Importado do arquivo',
	},
};
const textoMidia = (m) => (m ? `${m.tipo === 'rolo' ? 'Rolo' : 'Folha'} ${m.papel.largura} × ${m.papel.altura} mm, etiqueta ${m.etiqueta.largura} × ${m.etiqueta.altura} mm, ${m.colunas} × ${m.linhas}` : '');
/** Layout no log: quantidade de elementos e, na alteração, quais mudaram (o JSON inteiro poluiria o histórico). */
function resumoLayout(antes, depois) {
	const ea = new Map(((antes && antes.elementos) || []).map((e) => [e.id, JSON.stringify(e)]));
	const ed = new Map(((depois && depois.elementos) || []).map((e) => [e.id, JSON.stringify(e)]));
	const base = `${ed.size} elemento(s)`;
	if (!antes) return base;
	const incluidos = [...ed.keys()].filter((k) => !ea.has(k));
	const removidos = [...ea.keys()].filter((k) => !ed.has(k));
	const alterados = [...ed.keys()].filter((k) => ea.has(k) && ea.get(k) !== ed.get(k));
	const partes = [];
	if (incluidos.length) partes.push(`incluídos: ${incluidos.join(', ')}`);
	if (alterados.length) partes.push(`alterados: ${alterados.join(', ')}`);
	if (removidos.length) partes.push(`removidos: ${removidos.join(', ')}`);
	return partes.length ? `${base} (${partes.join('; ')})` : base;
}
const paraLog = (m, layoutAntes) => (m ? {
	nome: m.nome, descricao: m.descricao, origem: (variaveis.ORIGENS[m.origem] || {}).rotulo || m.origem, unidade: variaveis.UNIDADES[m.unidade] || m.unidade,
	midia: textoMidia(m.midia), layout: resumoLayout(layoutAntes, m.layout), ajuste_x: m.ajuste_x, ajuste_y: m.ajuste_y, volumes_produto: m.volumes_produto,
	filial: m.filial || 'Todas', padrao: m.padrao, ativo: m.ativo, copiado_de: m.modelo_origem_id || '',
} : null);

// ------------------------------------------------------------------ catálogos
module.exports.gabaritos = (req, res) => res.json({ data: gabaritos.GABARITOS });

module.exports.catalogo = async function (req, res) {
	try {
		const origem = origemDe(req.params.origem);
		if (!variaveis.ORIGENS[origem]) return res.status(404).json({ message: 'Origem desconhecida.' });
		const custo = await helper.verificarPermissao('009.11', req.userId);
		res.json({
			origem, rotulo: variaveis.ORIGENS[origem].rotulo,
			unidades: variaveis.ORIGENS[origem].unidades.map((u) => ({ chave: u, rotulo: variaveis.UNIDADES[u] })),
			grupos: variaveis.paraTela(origem, (c) => (c === '009.11' ? custo : true), (c) => `Sem a permissão ${c}: o campo sai em branco. Liberação: ${caminho(c)}`),
			origens: Object.entries(variaveis.ORIGENS).map(([chave, o]) => ({ chave, rotulo: o.rotulo })),
		});
	} catch (erro) { responderErro(res, erro); }
};

// ------------------------------------------------------------------ modelos
module.exports.listar = async function (req, res) {
	try {
		res.json(await modelos.listar(req.query, await filiais.permitidas(req)));
	} catch (erro) {
		// Filtro avançado inválido (catálogo em controllers/geral/etiqueta_filtros.js)
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		responderErro(res, erro);
	}
};

/** GET /etiquetas/modelos/filtros — catálogo do filtro avançado da listagem de modelos. */
module.exports.filtros = (req, res) => etiquetaFiltros.catalogo(req, res);

async function lerLiberado(req, id) {
	const m = await modelos.ler(id);
	if (!m || (m.filial && !(await filiais.liberada(req, m.filial)))) return null;
	return m;
}

module.exports.ler = async function (req, res) {
	try {
		const m = await lerLiberado(req, decodificar(req.params.id));
		if (!m) return res.status(404).json({ message: 'Modelo de etiqueta não encontrado.' });
		m.emissoes = await modelos.emissoesDoModelo(m.id);
		res.json(m);
	} catch (erro) { responderErro(res, erro); }
};

/** Confere empresa (liberada e existente) e nome repetido; devolve a lista de problemas. */
async function conferirGravacao(req, dados, id) {
	const problemas = [];
	if (dados.filial !== null) {
		if (!(await filiais.liberada(req, dados.filial))) problemas.push('Empresa não liberada para você');
		else {
			const [e] = await modelos.consultar(`SELECT FILIAL FROM ${bancoEmpresa.banco('principal')}.empresas WHERE FILIAL = :f`, { f: dados.filial });
			if (!e) problemas.push('Empresa não encontrada');
		}
	}
	if (dados.nome && await modelos.nomeRepetido(dados.nome, dados.origem, id)) problemas.push(`Já existe um modelo "${dados.nome}" nas etiquetas de ${variaveis.ORIGENS[dados.origem].rotulo.toLowerCase()}`);
	return problemas;
}

module.exports.criar = async function (req, res) {
	if (!await helper.verificarPermissao('085.02', req.userId)) return semPermissao(res, 'cadastrar modelos de etiqueta', '085.02');
	try {
		const { dados, problemas } = layoutSvc.validarModelo(req.body || {});
		if (!problemas.length) problemas.push(...await conferirGravacao(req, dados, 0));
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), problemas });
		const id = await publico.transaction((t) => modelos.incluir(dados, req.userId, t));
		const m = await modelos.ler(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(m), descricao: m.nome });
		res.status(201).json(m);
	} catch (erro) { responderErro(res, erro); }
};

module.exports.alterar = async function (req, res) {
	if (!await helper.verificarPermissao('085.03', req.userId)) return semPermissao(res, 'alterar modelos de etiqueta', '085.03');
	try {
		const id = decodificar(req.params.id);
		const atual = await lerLiberado(req, id);
		if (!atual) return res.status(404).json({ message: 'Modelo de etiqueta não encontrado.' });
		const corpo = req.body || {};
		let validacao;
		if (atual.sistema === 'S') {
			// Modelo pronto: só padrão, ativo, empresa e ajuste X/Y (o layout é o mesmo em todos os clientes)
			const proibidos = ['nome', 'descricao', 'origem', 'unidade', 'gabarito', 'midia', 'layout', 'volumes_produto']
				.filter((c) => corpo[c] !== undefined && JSON.stringify(corpo[c]) !== JSON.stringify(atual[c]));
			if (proibidos.length) return res.status(422).json({ message: 'Este é um modelo pronto do sistema: o layout, o nome e a mídia não mudam. Use "Copiar" para criar um modelo seu a partir dele.' });
			validacao = layoutSvc.validarModelo({ padrao: corpo.padrao, ativo: corpo.ativo, filial: corpo.filial, ajuste_x: corpo.ajuste_x, ajuste_y: corpo.ajuste_y }, atual);
		} else {
			validacao = layoutSvc.validarModelo(corpo, atual);
		}
		const { dados, problemas } = validacao;
		if (!problemas.length) problemas.push(...await conferirGravacao(req, dados, id));
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), problemas });
		await publico.transaction((t) => modelos.alterar(id, dados, req.userId, atual.sistema === 'S', t));
		const m = await modelos.ler(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes: paraLog(atual, atual.layout), depois: paraLog(m, atual.layout), descricao: m.nome });
		res.json(m);
	} catch (erro) { responderErro(res, erro); }
};

/**
 * Exclui um ou vários modelos (DELETE /modelos/1,2,3), tudo ou nada: se algum for pronto do sistema (422), já tiver
 * emissões ou for o modelo do parâmetro ao faturar (409, com a lista dos que impedem), nenhum é excluído.
 */
module.exports.excluir = async function (req, res) {
	if (!await helper.verificarPermissao('085.04', req.userId)) return semPermissao(res, 'excluir modelos de etiqueta', '085.04');
	try {
		const ids = [...new Set(String(req.params.id || '').split(',').map(decodificar).filter((n) => n > 0))].slice(0, 200);
		if (!ids.length) return res.status(404).json({ message: 'Modelo de etiqueta não encontrado.' });
		const atuais = [];
		for (const id of ids) {
			const m = await lerLiberado(req, id);
			if (!m) return res.status(404).json({ message: `Modelo de etiqueta ${id} não encontrado.` });
			atuais.push(m);
		}
		const prontos = atuais.filter((m) => m.sistema === 'S');
		if (prontos.length) return res.status(422).json({ message: `Os modelos prontos do sistema não podem ser excluídos (${prontos.map((m) => m.nome).join(', ')}). Se não usar, inative. Nenhum modelo foi excluído.` });
		const usos = [];
		for (const m of atuais) {
			const emissoes = await modelos.emissoesDoModelo(m.id);
			if (emissoes > 0) usos.push({ registro: m.nome, usado_em: 'emissões de etiquetas', quantidade: emissoes, texto: `já foi usado em ${emissoes} emissão(ões) de etiquetas` });
			const [param] = await modelos.consultar(`SELECT COUNT(*) qtd FROM ${bancoEmpresa.banco('principal')}.empresa_parametros WHERE etiqueta_modelo_faturar = :id`, { id: m.id }).catch(() => [{ qtd: 0 }]);
			if (Number(param.qtd) > 0) usos.push({ registro: m.nome, usado_em: 'Imprimir etiquetas ao faturar (Empresas > Parâmetros da empresa)', quantidade: Number(param.qtd), texto: `é o modelo de "imprimir etiquetas ao faturar" de ${param.qtd} empresa(s) (Empresas > Parâmetros da empresa; troque o parâmetro antes de excluir)` });
		}
		if (usos.length) {
			const message = ids.length === 1
				? `O modelo "${atuais[0].nome}" ${usos.map((u) => u.texto).join(' e ')} e não pode ser excluído. Inative o modelo.`
				: `Nenhum dos modelos selecionados foi excluído. Em uso: ${usos.map((u) => `"${u.registro}" ${u.texto}`).join('; ')}. Inative esses modelos ou desmarque-os e exclua os demais.`;
			return res.status(409).json({ message, usos: usos.map(({ texto, ...u }) => u), bloqueados: [...new Set(usos.map((u) => u.registro))] });
		}
		await publico.transaction(async (t) => { for (const m of atuais) await modelos.excluir(m.id, t); });
		for (const m of atuais) await auditoria.registrar(req, { ...LOG, registroId: m.id, acao: 'E', antes: paraLog(m), descricao: m.nome });
		res.json({ ok: true, excluidos: atuais.length });
	} catch (erro) { responderErro(res, erro); }
};

// ------------------------------------------------------------------ exportar / importar a configuração (outra base)

/**
 * GET /modelos/exportar?ids=1,2,3 (ou sem ids: os modelos dos filtros da listagem — texto, origem, unidade, ativo,
 * sistema, avancado) — arquivo .json com o envelope de services/etiquetas/transferencia.js. 085.01. Só modelos de
 * todas as empresas ou das liberadas; no máximo 50 por arquivo (422 acima disso).
 */
module.exports.exportar = async function (req, res) {
	if (!await helper.verificarPermissao('085.01', req.userId)) return semPermissao(res, 'exportar a configuração dos modelos de etiqueta', '085.01');
	try {
		const ids = [...new Set(String(req.query.ids || '').split(',').map(decodificar).filter((n) => n > 0))];
		let lista = [];
		if (ids.length) {
			if (ids.length > transferencia.MAX_MODELOS) return res.status(422).json({ message: `No máximo ${transferencia.MAX_MODELOS} modelos por arquivo (foram escolhidos ${ids.length}).` });
			for (const id of ids) {
				const m = await lerLiberado(req, id);
				if (!m) return res.status(404).json({ message: `Modelo de etiqueta ${id} não encontrado.` });
				lista.push(m);
			}
		} else {
			const { limit, offset, somente_total, colunas, ids: _ids, ...filtrosLista } = req.query;
			const r = await modelos.listar({ ...filtrosLista, layout: '1', limit: transferencia.MAX_MODELOS + 1 }, await filiais.permitidas(req));
			if (r.total > transferencia.MAX_MODELOS) return res.status(422).json({ message: `Os filtros trazem ${r.total} modelos; o arquivo leva no máximo ${transferencia.MAX_MODELOS}. Marque os modelos na grid ou refine os filtros.` });
			lista = r.data;
		}
		if (!lista.length) return res.status(404).json({ message: 'Nenhum modelo de etiqueta para exportar.' });
		const arquivo = transferencia.nomeArquivo(lista);
		res.set('Content-Disposition', `attachment; filename="${arquivo}"`);
		res.set('X-Arquivo', arquivo);
		res.json(transferencia.envelope(lista));
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		responderErro(res, erro);
	}
};

/**
 * POST /modelos/importar { arquivo: <envelope>, nome_arquivo?, bytes?, simular? } — 085.02.
 * simular=true: só a análise (200) para a tela mostrar a prévia; sem simular: cria como modelos NOVOS os que passaram
 * na validação (201 { criados, recusados, modelos }), com auditoria em cada um. Envelope inválido ou nenhum modelo
 * válido: 422 { message, problemas, modelos: [{ indice, nome, problemas }] }.
 */
module.exports.importar = async function (req, res) {
	if (!await helper.verificarPermissao('085.02', req.userId)) return semPermissao(res, 'importar modelos de etiqueta', '085.02');
	try {
		const corpo = req.body || {};
		const arq = corpo.arquivo;
		const problemasArquivo = transferencia.conferirEnvelope(arq, corpo.bytes);
		if (problemasArquivo.length) return res.status(422).json({ message: problemasArquivo.join('; '), problemas: problemasArquivo, modelos: [] });
		const nomeArquivo = String(corpo.nome_arquivo || '').replace(/[^\p{L}\p{N}_ .()\-]/gu, '').slice(0, 120) || 'arquivo';
		const origens = arq.modelos.map((m) => origemDe(m && m.origem)).filter((o) => variaveis.ORIGENS[o]);
		const analise = transferencia.analisar(arq, await modelos.nomesPorOrigem(origens));
		const validos = analise.filter((m) => m.situacao === 'criar');
		const resumo = {
			arquivo: { nome: nomeArquivo, versao: Number(arq.versao), exportado_em: arq.exportado_em || null, quantidade: arq.modelos.length },
			total: analise.length, validos: validos.length, renomeados: validos.filter((m) => m.renomeado).length, recusados: analise.length - validos.length,
		};
		if (corpo.simular === true || corpo.simular === 'S' || corpo.simular === '1') {
			return res.json({ ...resumo, modelos: analise.map(transferencia.publico) });
		}
		if (!validos.length) {
			const problemas = analise.map((m) => `Modelo ${m.indice}${m.nome ? ` ("${m.nome}")` : ''}: ${m.problemas.join('; ')}`);
			return res.status(422).json({ message: `Nenhum modelo do arquivo pôde ser importado. ${problemas.join(' | ')}`, problemas, modelos: analise.map(transferencia.publico) });
		}
		const ids = await publico.transaction(async (t) => {
			const criados = [];
			for (const m of validos) criados.push(await modelos.incluir(m.dados, req.userId, t));
			return criados;
		});
		const exportadoEm = arq.exportado_em ? ` (exportado em ${String(arq.exportado_em).slice(0, 16).replace('T', ' ')})` : '';
		for (let i = 0; i < validos.length; i++) {
			const m = await modelos.ler(ids[i]);
			validos[i].id = ids[i];
			await auditoria.registrar(req, { ...LOG, registroId: ids[i], acao: 'I', depois: { ...paraLog(m), importado_de: `${nomeArquivo}${exportadoEm}` }, descricao: m ? m.nome : validos[i].nome });
		}
		const lista = analise.map(transferencia.publico);
		res.status(201).json({ ...resumo, criados: validos.length, modelos: lista });
	} catch (erro) { responderErro(res, erro); }
};

module.exports.copiar = async function (req, res) {
	if (!await helper.verificarPermissao('085.02', req.userId)) return semPermissao(res, 'cadastrar modelos de etiqueta', '085.02');
	try {
		const id = decodificar(req.params.id);
		const origemModelo = await lerLiberado(req, id);
		if (!origemModelo) return res.status(404).json({ message: 'Modelo de etiqueta não encontrado.' });
		const nome = String((req.body && req.body.nome) || `${origemModelo.nome} (cópia)`).trim();
		const { dados, problemas } = layoutSvc.validarModelo({ ...origemModelo, nome, padrao: 'N', ativo: 'S', ...(req.body && req.body.filial !== undefined ? { filial: req.body.filial } : {}) });
		if (!problemas.length) problemas.push(...await conferirGravacao(req, dados, 0));
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), problemas });
		dados.modelo_origem_id = origemModelo.id;
		const novo = await publico.transaction((t) => modelos.incluir(dados, req.userId, t));
		const m = await modelos.ler(novo);
		await auditoria.registrar(req, { ...LOG, registroId: novo, acao: 'I', depois: paraLog(m), descricao: m.nome });
		res.status(201).json(m);
	} catch (erro) { responderErro(res, erro); }
};

// ------------------------------------------------------------------ geração
function enviarPdf(res, r, nome) {
	res.set('Content-Type', 'application/pdf');
	res.set('Content-Disposition', `inline; filename="${nome}"`);
	res.set('X-Etiquetas-Total', String(r.total ?? ''));
	res.set('X-Etiquetas-Paginas', String(r.paginas ?? ''));
	if (r.geracao) res.set('X-Etiquetas-Geracao', r.geracao);
	// Avisos (EAN inválido, nota sem chave, custo sem permissão...) em JSON codificado: o front mostra junto do PDF
	res.set('X-Etiquetas-Avisos', encodeURIComponent(JSON.stringify((r.avisos || []).slice(0, 30))));
	res.set('Access-Control-Expose-Headers', 'X-Etiquetas-Total, X-Etiquetas-Paginas, X-Etiquetas-Geracao, X-Etiquetas-Avisos');
	res.send(r.buffer);
}

module.exports.gerar = async function (req, res) {
	try {
		const corpo = req.body || {};
		// A origem vem do modelo (ou do corpo, para usar o padrão): a permissão é conferida antes de ler qualquer documento
		let origem = origemDe(corpo.origem);
		if (!origem && corpo.modelo_id) { const m = await modelos.ler(decodificar(corpo.modelo_id)); origem = m ? m.origem : ''; }
		if (!GERAR[origem]) return res.status(corpo.modelo_id ? 404 : 422).json({ message: corpo.modelo_id ? 'Modelo de etiqueta não encontrado.' : `Informe o modelo ou a origem (${LISTA_ORIGENS}).` });
		if (!await algumaPermissao(req, GERAR[origem])) return semPermissao(res, `gerar etiquetas de ${variaveis.ORIGENS[origem].rotulo.toLowerCase()}`, GERAR[origem]);
		const r = await geracao.gerar(req, corpo, { usuario: await apelido(req) });
		if (r.simulado) return res.json({ total: r.total, paginas: r.paginas, por_documento: r.por_documento, avisos: r.avisos, modelo: { id: r.modelo.id, nome: r.modelo.nome } });
		enviarPdf(res, r, `etiquetas-${origem.toLowerCase()}-${r.geracao}.pdf`);
	} catch (erro) { responderErro(res, erro); }
};

/**
 * Prévia: o layout em edição (midia/gabarito + layout + origem + unidade) ou um modelo gravado (modelo_id), com os dados
 * de exemplo do catálogo ou de um documento real (registro). Não grava histórico.
 */
module.exports.previa = async function (req, res) {
	try {
		const corpo = req.body || {};
		let modelo = corpo.modelo_id ? await lerLiberado(req, decodificar(corpo.modelo_id)) : null;
		if (corpo.modelo_id && !modelo) return res.status(404).json({ message: 'Modelo de etiqueta não encontrado.' });
		if (!modelo || corpo.layout) {
			const { dados, problemas } = layoutSvc.validarModelo({ nome: 'Prévia', ...(modelo || {}), ...corpo });
			if (problemas.length) return res.status(422).json({ message: problemas.join('; '), problemas });
			modelo = { ...(modelo || {}), ...dados, ajuste_x: dados.ajuste_x, ajuste_y: dados.ajuste_y };
		}
		const permitidos = [...CONFIGURAR, ...(GERAR[modelo.origem] || [])];
		if (!await algumaPermissao(req, permitidos)) return semPermissao(res, 'ver a prévia das etiquetas', permitidos);

		const usuario = await apelido(req);
		if (corpo.registro) {
			const r = await geracao.gerar(req, { ...corpo, registros: [{ id: corpo.registro, ...(corpo.volumes ? { volumes: corpo.volumes } : {}) }] }, { layoutAvulso: { ...modelo, ativo: 'S' }, registrarEmissao: false, usuario, limite: 50 });
			return enviarPdf(res, r, 'previa-etiquetas.pdf');
		}
		// Sem registro: dados de exemplo, a quantidade pedida (padrão: 1; no máximo uma página)
		const porPagina = modelo.midia.colunas * modelo.midia.linhas;
		const qtd = Math.min(Math.max(parseInt(corpo.quantidade, 10) || 1, 1), porPagina);
		const exemplo = { ...variaveis.exemplos(modelo.origem), ...dadosSvc.geral(new Date(), usuario) };
		const etiquetas = Array.from({ length: qtd }, (_, i) => ({ ...exemplo, 'volume.numero': String(i + 1), 'volume.total': String(qtd), 'volume.texto': `${i + 1}/${qtd}`, 'geral.copia': '1' }));
		const posicao = Math.min(Math.max(parseInt(corpo.posicao_inicial, 10) || 1, 1), porPagina);
		const pdf = await gerarPdf({ midia: modelo.midia, layout: modelo.layout, etiquetas, posicaoInicial: posicao, ajuste: { x: modelo.ajuste_x, y: modelo.ajuste_y }, titulo: 'Prévia de etiquetas' });
		enviarPdf(res, { ...pdf, total: qtd }, 'previa-etiquetas.pdf');
	} catch (erro) { responderErro(res, erro); }
};

/** Folha de calibração: bordas, cruz no centro e número de cada etiqueta da mídia, com o ajuste X/Y informado. */
module.exports.calibracao = async function (req, res) {
	try {
		const corpo = req.body || {};
		const modelo = corpo.modelo_id ? await lerLiberado(req, decodificar(corpo.modelo_id)) : null;
		if (corpo.modelo_id && !modelo) return res.status(404).json({ message: 'Modelo de etiqueta não encontrado.' });
		const permitidos = [...CONFIGURAR, ...new Set(Object.values(GERAR).flat())];
		if (!await algumaPermissao(req, permitidos)) return semPermissao(res, 'imprimir a folha de calibração', ['085.01']);
		const m = layoutSvc.validarMidia(corpo.midia || (modelo && !corpo.gabarito ? modelo.midia : null), corpo.gabarito);
		if (m.problemas.length) return res.status(422).json({ message: m.problemas.join('; ') });
		const ajuste = { x: corpo.ajuste_x !== undefined ? Number(corpo.ajuste_x) || 0 : modelo ? modelo.ajuste_x : 0, y: corpo.ajuste_y !== undefined ? Number(corpo.ajuste_y) || 0 : modelo ? modelo.ajuste_y : 0 };
		const pdf = await gerarPdf({ midia: m.midia, layout: { elementos: [] }, calibracao: true, ajuste, titulo: 'Folha de calibração' });
		enviarPdf(res, { ...pdf, total: m.midia.colunas * m.midia.linhas }, 'calibracao-etiquetas.pdf');
	} catch (erro) { responderErro(res, erro); }
};

/** Documentos para a tela de geração: itens (pedido/nota), volumes e caixas — sem gerar nada. */
module.exports.documentos = async function (req, res) {
	try {
		const origem = origemDe(req.params.origem);
		if (!GERAR[origem]) return res.status(404).json({ message: 'Origem desconhecida.' });
		if (!await algumaPermissao(req, GERAR[origem])) return semPermissao(res, `gerar etiquetas de ${variaveis.ORIGENS[origem].rotulo.toLowerCase()}`, GERAR[origem]);
		const registros = geracao.registrosDoCorpo({ ids: req.query.ids });
		if (!registros.length) return res.status(422).json({ message: 'Informe os documentos (ids=1,2,3)' });
		if (registros.length > geracao.MAX_DOCUMENTOS) return res.status(422).json({ message: `No máximo ${geracao.MAX_DOCUMENTOS} documentos` });
		const usadas = new Set(['*itens', 'item.codigo']);
		const docs = await geracao.carregar(req, origem, registros.map((r) => r.id), { usadas, podeCusto: false, setor: req.query.setor, registros, incluirFaturadas: req.query.incluir_faturadas === 'S' });
		const ids = new Set(docs.map((d) => d.id));
		res.json({
			origem,
			faltam: registros.map((r) => r.id).filter((id) => !ids.has(id)),
			data: docs.map((d) => ({
				id: d.id, rotulo: d.rotulo, filial: d.filial, volumes: d.volumes,
				// origens sem cliente (produção) e o título a receber trazem o próprio resumo
				cliente: d.resumo || d.valores['cliente.nome'] || d.valores['destinatario.nome'] || '', cidade_uf: d.resumo ? '' : d.valores['entrega.cidade_uf'] || '',
				cancelada: d.cancelada || false, autorizada: d.autorizada, tem_chave: d.temChave,
				itens: origem === 'CAIXA' ? undefined : (d.itens || []).map((i) => ({
					seq: i.seq, codigo: i.valores['item.codigo'], descricao: i.valores['item.descricao'], unidade: i.valores['item.unidade'],
					quantidade: i.quantidade, quantidade_texto: i.valores['item.quantidade'], volumes_produto: expansao.volumesDoProduto(i.volumesProduto, i.quantidade),
					separada: i.valores['item.quantidade_separada'] || null,
				})),
				caixas: origem === 'CAIXA' ? (d.volumesDetalhe || []).map((c, n) => ({ id: d.caixasIds[n], numero: c['caixa.texto'], codigo_barras: c['caixa.codigo_barras'], peso: c['caixa.peso'], faturada: c['caixa.faturada'] })) : undefined,
			})),
		});
	} catch (erro) { responderErro(res, erro); }
};

module.exports.emissoes = async function (req, res) {
	try {
		const origem = origemDe(req.query.origem);
		if (!GERAR[origem]) return res.status(422).json({ message: `Informe a origem (${LISTA_ORIGENS}).` });
		if (!await algumaPermissao(req, GERAR[origem])) return semPermissao(res, `ver as emissões de etiquetas de ${variaveis.ORIGENS[origem].rotulo.toLowerCase()}`, GERAR[origem]);
		const ids = String(req.query.registros || '').split(',').filter(Boolean);
		res.json({ data: await geracao.emissoes(req, origem, ids, req.query.limit) });
	} catch (erro) { responderErro(res, erro); }
};

/** Parâmetro da empresa "imprimir etiquetas ao faturar": { imprimir: 'S'|'N', modelo: { id, nome } | null }. */
module.exports.parametroFaturar = async function (req, res) {
	try {
		const filial = Number(req.query.filial) || 0;
		if (!filial) return res.status(422).json({ message: 'Informe a empresa (filial).' });
		if (!(await filiais.liberada(req, filial))) return res.status(404).json({ message: 'Empresa não encontrada.' });
		const colunas = await parametrosCliente.colunasExistentes('empresa_parametros', ['etiqueta_imprimir_faturar', 'etiqueta_modelo_faturar']);
		let linha = {};
		if (colunas.length === 2) {
			[linha = {}] = await modelos.consultar(`SELECT etiqueta_imprimir_faturar, etiqueta_modelo_faturar FROM ${bancoEmpresa.banco('principal')}.empresa_parametros WHERE empresa_id = :f`, { f: filial });
		}
		const imprimir = linha.etiqueta_imprimir_faturar === 'S' ? 'S' : 'N';
		let modelo = Number(linha.etiqueta_modelo_faturar) > 0 ? await modelos.ler(linha.etiqueta_modelo_faturar) : null;
		if (!modelo || modelo.ativo !== 'S' || modelo.origem !== 'FATURAMENTO') modelo = await modelos.padraoDaOrigem('FATURAMENTO', filial);
		res.json({ filial, imprimir, modelo: modelo ? { id: modelo.id, nome: modelo.nome, unidade: modelo.unidade } : null, impressao_direta: false });
	} catch (erro) { responderErro(res, erro); }
};

module.exports._internos = { resumoLayout, paraLog, semPermissao, caminho, GERAR, enviarPdf, apelido };
