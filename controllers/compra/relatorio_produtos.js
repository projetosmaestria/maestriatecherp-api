const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { TIPOS } = require('../../utils/produto_tipos');
const servico = require('../../services/estoque/relatorio_produtos');
const planilha = require('./planilha_estoque');
const filtrosPlanilha = require('./planilha_estoque_filtros');

/*
 * Compras > Estoque > Relatórios > Relatório de produtos (desktop _Shared/RelProdutos.pas, TRel_Produtos, permissão 009.05).
 * Decisões em api/docs/relatorio_produtos/01_levantamento.md; a consulta em services/estoque/relatorio_produtos.js.
 *
 *   GET /relatorio_produtos          produtos do filtro com os campos escolhidos, subtotais por agrupamento e, se pedidas,
 *                                    as seções de cada produto (estoque por setor, composição, serviços, associados,
 *                                    clientes e fornecedores do período). offset/limit (-1 = todos, para exportar)
 *   GET /relatorio_produtos/opcoes   campos, listas (grupo, subgrupo, marca, categoria, tipos), setores, locais, canais de
 *                                    integração, ordens, agrupamentos, rótulos, casas decimais e permissões
 *
 * Só leitura. Estoque e locais só dos setores liberados ao usuário; clientes e fornecedores só das notas das empresas
 * liberadas. Custo médio e último custo só com 009.11 (o desktop não conferia).
 */

const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const lista = (v) => [...new Set(String(v ?? '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0))];
const listaComZero = (v) => [...new Set(String(v ?? '').split(',').filter((x) => /^\d+$/.test(x.trim())).map((x) => parseInt(x, 10)))];
const sim = (v) => String(v ?? '').toUpperCase() === 'S';
const dataValida = (v) => {
	const s = String(v ?? '').trim();
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
	const d = new Date(`${s}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : '';
};
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

const diasEntre = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);

const LIMITE_PAGINA = 500;
// Clientes e fornecedores leem as notas do período: até 2 anos (o desktop não limitava, mas lia produto a produto)
const MAXIMO_DIAS_PERIODO = 731;
const LIMITE_EXPORTACAO = 20000;
const LIMITE_EXPORTACAO_SECOES = 3000;

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const PERMISSAO = {
	relatorio: { codigo: '009.05', nome: 'Relatórios', item: 'Cadastros &gt; Produtos &gt; 009 - Cadastro' },
	custos: { codigo: '009.11', nome: 'Visualizar custos', item: 'Cadastros &gt; Produtos &gt; 009 - Cadastro' },
};
const pode = (req, chave) => helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId);

async function exigir(req, res) {
	if (await pode(req, 'relatorio')) return true;
	const p = PERMISSAO.relatorio;
	res.status(403).json({
		message: `Você não tem permissão para emitir o relatório de produtos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item} &gt; Marcar ${p.nome} (${p.codigo})</small>`,
		permissao: p.codigo,
	});
	return false;
}

/*
 * Campos do relatório (clbCampos do desktop, na mesma ordem). `custos`: só com 009.11. `fixo`: sempre impresso
 * (a descrição, como no desktop). O desktop marcava só a descrição; aqui o padrão traz também código, unidade e estoque.
 */
function campos(rotulos = { id1: 'Identificação 1', id2: 'Identificação 2', marca: 'Marca' }) {
	return [
		{ chave: 'codigo', rotulo: 'Código', padrao: true },
		{ chave: 'barras', rotulo: 'Cód. barras / Núm. fabricante' },
		{ chave: 'id1', rotulo: rotulos.id1 },
		{ chave: 'id2', rotulo: rotulos.id2 },
		{ chave: 'descricao', rotulo: 'Descrição', padrao: true, fixo: true },
		{ chave: 'descricao_reduzida', rotulo: 'Descrição reduzida' },
		{ chave: 'indexado', rotulo: 'Indexado' },
		{ chave: 'local', rotulo: 'Local' },
		{ chave: 'unidade', rotulo: 'Unidade', padrao: true },
		{ chave: 'estoque', rotulo: 'Estoque atual', padrao: true },
		{ chave: 'custo_medio', rotulo: 'Custo médio', custos: true },
		{ chave: 'ult_custo', rotulo: 'Último custo', custos: true },
		{ chave: 'ult_fornecedor', rotulo: 'Último fornecedor' },
		{ chave: 'ult_compra', rotulo: 'Data da última compra' },
		{ chave: 'grupo', rotulo: 'Grupo' },
		{ chave: 'subgrupo', rotulo: 'Subgrupo' },
		{ chave: 'garantia', rotulo: 'Garantia' },
		{ chave: 'peso', rotulo: 'Peso' },
		{ chave: 'lote_serie', rotulo: 'Controle lote/série' },
		{ chave: 'curva', rotulo: 'Curva' },
		{ chave: 'ativo', rotulo: 'Ativo' },
		{ chave: 'class_fiscal', rotulo: 'Classificação fiscal' },
		{ chave: 'class_fiscal_descricao', rotulo: 'Descrição da classificação fiscal' },
		{ chave: 'estoque_min', rotulo: 'Estoque mínimo' },
		{ chave: 'marca', rotulo: rotulos.marca },
		{ chave: 'aplicacao', rotulo: 'Aplicação' },
	];
}

// Seções por produto (opções "Exibir" do desktop e "Separar estoque por setor")
const SECOES = {
	setores: 'Estoque por setor', composicao: 'Composição', servicos: 'Serviços', associados: 'Produtos associados',
	clientes: 'Clientes que compraram no período', fornecedores: 'Fornecedores que venderam no período',
};

const PADROES = { situacao: 'ativos', indexado: 'todos', site: 'todos', fotos: 'todos', observacoes: 'todos', data: 'cadastro', ordem: 'descricao', agrupar: 'nenhum' };
const escolha = (q, chave, opcoes) => (Object.prototype.hasOwnProperty.call(opcoes, q[chave]) ? q[chave] : PADROES[chave]);

/** Filtros da tela, validados (valores desconhecidos voltam ao padrão). */
function lerFiltros(q = {}) {
	const tiposPedidos = listaComZero(q.tipos).filter((t) => TIPOS[t] !== undefined);
	const periodo = (prefixo) => ({ de: dataValida(q[`${prefixo}_de`]), ate: dataValida(q[`${prefixo}_ate`]) });
	return {
		codigo_de: inteiro(q.codigo_de),
		codigo_ate: inteiro(q.codigo_ate),
		grupo: lista(q.grupo),
		subgrupo: [...new Set(String(q.subgrupo ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d+:\d+$/.test(s)))],
		marca: lista(q.marca),
		categoria: lista(q.categoria),
		fornecedor: lista(q.fornecedor),
		ncm: String(q.ncm ?? '').replace(/\D/g, '').slice(0, 8),
		setores: lista(q.setores),
		local: String(q.local ?? '').trim().slice(0, 60),
		situacao: escolha(q, 'situacao', servico.SITUACOES),
		indexado: escolha(q, 'indexado', servico.SIM_NAO),
		site: escolha(q, 'site', servico.SIM_NAO),
		fotos: escolha(q, 'fotos', servico.SIM_NAO),
		observacoes: escolha(q, 'observacoes', servico.SIM_NAO),
		// Sem tipo escolhido: todos (o desktop vinha com os 12 marcados)
		tipos: tiposPedidos.length === Object.keys(TIPOS).length ? [] : tiposPedidos,
		data: escolha(q, 'data', servico.DATAS),
		data_de: dataValida(q.data_de),
		data_ate: dataValida(q.data_ate),
		lancamento: sim(q.lancamento),
		lancamento_de: dataValida(q.lancamento_de),
		lancamento_ate: dataValida(q.lancamento_ate),
		promocao: sim(q.promocao),
		canal: servico.CANAIS[q.canal] ? q.canal : '',
		nao_integrados: sim(q.nao_integrados),
		texto: String(q.texto ?? '').trim().slice(0, 100),
		ordem: escolha(q, 'ordem', servico.ORDENS),
		agrupar: escolha(q, 'agrupar', servico.AGRUPAMENTOS),
		exibir: Object.fromEntries(Object.keys(SECOES).map((s) => [s, sim(q[`exibir_${s}`])])),
		clientes: periodo('clientes'),
		fornecedores: periodo('fornecedores'),
		tabela: 0,
	};
}

/** Paginação: limit -1 (ou 0) devolve tudo; senão no máximo 500 por página. */
function lerPaginacao(q = {}) {
	const pedido = q.limit === undefined ? 50 : parseInt(q.limit, 10);
	const limit = Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, LIMITE_PAGINA) : -1;
	return { limit, offset: limit > 0 ? Math.max(parseInt(q.offset, 10) || 0, 0) : 0 };
}

/** Problema dos filtros que impede a consulta (mensagem para a tela) ou ''. */
function conferirFiltros(f) {
	if (f.codigo_de && f.codigo_ate && f.codigo_de > f.codigo_ate) return 'O código inicial é maior que o final.';
	if (f.data_de && f.data_ate && f.data_de > f.data_ate) return 'A data inicial do cadastro é maior que a final.';
	if (f.lancamento && f.lancamento_de && f.lancamento_ate && f.lancamento_de > f.lancamento_ate) return 'A data inicial do lançamento é maior que a final.';
	for (const [secao, nome] of [['clientes', 'dos clientes'], ['fornecedores', 'dos fornecedores']]) {
		if (!f.exibir[secao]) continue;
		const p = f[secao];
		if (!p.de || !p.ate) return `Informe o período ${nome} (data inicial e final).`;
		if (p.de > p.ate) return `A data inicial do período ${nome} é maior que a final.`;
		if (diasEntre(p.de, p.ate) > MAXIMO_DIAS_PERIODO) return `O período ${nome} pode ter no máximo 2 anos.`;
	}
	return '';
}

/**
 * Setores de onde vêm estoque e locais: os escolhidos (se liberados) ou, sem escolha, os liberados que compõem o estoque
 * atual (EST_ATUAL = 'X', como o desktop). `negados`: escolheu setor que não pode ver.
 */
async function setoresDoRelatorio(req, f) {
	const liberados = await planilha.setoresLiberados(req, 0);
	if (!f.setores.length) return { setores: liberados.filter((s) => s.compoe_atual), negados: false };
	const escolhidos = liberados.filter((s) => f.setores.includes(s.codigo));
	return { setores: escolhidos, negados: escolhidos.length < f.setores.length };
}

const temSecaoPorProduto = (exibir) => Object.entries(exibir).some(([s, v]) => v && s !== 'setores');

/** GET /relatorio_produtos */
async function index(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const f = lerFiltros(req.query);
		const problema = conferirFiltros(f);
		if (problema) return res.status(400).json({ message: problema });
		const { limit, offset } = lerPaginacao(req.query);
		const [{ setores, negados }, custos] = await Promise.all([setoresDoRelatorio(req, f), pode(req, 'custos')]);
		if (negados) return res.status(403).json({ message: 'Você não tem permissão para acessar um ou mais setores escolhidos.' });
		if (f.promocao) f.tabela = (await planilha.tabelasDoUsuario(req)).padrao;
		// Sem setor liberado: o relatório sai só com o cadastro (estoque zero), como um setor que não existe
		const codigos = setores.length ? setores.map((s) => s.codigo) : [-1];
		const dia = hoje();
		const { total, subtotais } = await servico.contar(f, codigos, dia);
		const limiteExportacao = temSecaoPorProduto(f.exibir) ? LIMITE_EXPORTACAO_SECOES : LIMITE_EXPORTACAO;
		if (limit < 0 && total > limiteExportacao) {
			return res.status(400).json({
				message: `O filtro trouxe ${total.toLocaleString('pt-BR')} produtos; para exportar${temSecaoPorProduto(f.exibir) ? ' com as seções escolhidas' : ''} o limite é ${limiteExportacao.toLocaleString('pt-BR')}. Restrinja os filtros.`,
			});
		}
		const indice = custos ? await servico.indice() : 1;
		const linhas = total ? await servico.listar(f, codigos, { offset, limit, custos, indice, hoje: dia }) : [];
		const condFilial = await filiais.condicao(req, '__NF__.FILIAL');
		const data = await servico.anexarSecoes(linhas, f.exibir, {
			setores: codigos, clientesPeriodo: f.clientes, fornecedoresPeriodo: f.fornecedores, condFilial,
		});
		res.json({
			total,
			data,
			subtotais,
			totais: { produtos: total },
			contexto: {
				ver_custos: custos, agrupar: f.agrupar, ordem: f.ordem, exibir: f.exibir, tabela_promocao: f.tabela,
				setores: setores.map(({ codigo, nome, empresa }) => ({ codigo, nome, empresa })),
			},
		});
	} catch (erro) {
		console.error('Erro ao montar o relatório de produtos:', erro);
		res.status(500).json({ message: 'Não foi possível montar o relatório de produtos agora. Tente novamente.' });
	}
}

const paraLista = (objeto, nome = (v) => v) => Object.entries(objeto).map(([valor, v]) => ({ valor, texto: nome(v) }));

/** GET /relatorio_produtos/opcoes */
async function opcoes(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const [setores, casas, custos, listas, rotulos, canais] = await Promise.all([
			planilha.setoresLiberados(req, 0), planilha.casasDecimais(0), pode(req, 'custos'),
			filtrosPlanilha.listas(), filtrosPlanilha.rotulos(), servico.canaisDisponiveis(),
		]);
		const locais = await servico.locais(setores.map((s) => s.codigo));
		res.json({
			campos: campos(rotulos).filter((c) => !c.custos || custos),
			secoes: paraLista(SECOES),
			grupos: listas.grupo, subgrupos: listas.subgrupo, marcas: listas.marca, categorias: listas.categoria, tipos: listas.tipo_produto,
			setores: setores.map(({ codigo, nome, filial, empresa, compoe_atual: compoe, ativo }) => ({ codigo, nome, filial, empresa, compoe_atual: compoe, ativo })),
			locais, canais,
			situacoes: paraLista(servico.SITUACOES), sim_nao: paraLista(servico.SIM_NAO), datas: paraLista(servico.DATAS),
			ordens: paraLista(servico.ORDENS, (o) => o.nome), agrupamentos: paraLista(servico.AGRUPAMENTOS, (a) => a.nome),
			padroes: PADROES, rotulos, casas, permissoes: { custos },
			limites: { pagina: LIMITE_PAGINA, exportacao: LIMITE_EXPORTACAO, exportacao_secoes: LIMITE_EXPORTACAO_SECOES },
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções do relatório de produtos:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela.' });
	}
}

module.exports = { index, opcoes, campos, lerFiltros, lerPaginacao, conferirFiltros, setoresDoRelatorio, PADROES, SECOES, PERMISSAO };
