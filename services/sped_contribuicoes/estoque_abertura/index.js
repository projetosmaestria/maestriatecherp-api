const b = require('../../fiscal/dfe/banco');
const auditoria = require('../../../utils/auditoria');
const regras = require('./regras');
const leitura = require('./leitura');
const { raizLiberada, ErroSpedContrib } = require('../cadastro');
const { lerEstabelecimentos } = require('../leitura');

/*
 * Estoque de abertura da CBS (F150): cálculo e gravação, sem HTTP (docs/sped_contribuicoes/05_estoque_abertura.md).
 *
 * Um cálculo por pessoa jurídica (raiz do CNPJ), do inventário encerrado de 31/12/2026 de cada empresa. O sistema sugere e o
 * usuário confere: calcular de novo mantém o que já foi conferido, se a quantidade e o custo não mudaram. Fechar trava tudo.
 * Só grava quem tem todas as empresas do CNPJ liberadas. As compras ficam copiadas no item: a memória de cálculo precisa
 * continuar igual por 5 anos, mesmo que o inventário ou a nota mudem.
 */

const { PRI, lotes } = leitura;
const { n, r2, r7, texto, DESCRICOES, REGIMES, MOTIVOS, DATA_ESTOQUE } = regras;
const MESES = ['2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01', '2027-05-01', '2027-06-01'];
const MES_SUGERIDO = '2027-03-01';
const LOTE = 300;
const MAXIMO_CONFERENCIA = 5000;
const MAXIMO_NO_LOG = 200; // acima disso o log guarda só a contagem, e cada item guarda quem conferiu e quando
const ROTULOS = {
	REGIME: 'Regime em 31/12/2026', COMPETENCIA_ARQUIVO: 'Mês do arquivo', SITUACAO: 'Situação', DESCRICAO_ESTOQUE: 'Descrição do estoque', VALOR_ESTOQUE: 'Valor do estoque', VALOR_SEM_DIREITO: 'Valor sem direito', VALOR_DEVOLVIDO: 'Valor devolvido',
	MOTIVO: 'Motivo', CUSTO_INSUMOS: 'Custo de matéria-prima e embalagem', VALOR_PIS: 'PIS', VALOR_COFINS: 'COFINS', ALIQUOTA_PIS: 'Alíquota do PIS', ALIQUOTA_COFINS: 'Alíquota da COFINS', OBSERVACAO: 'Observação',
};
const CAMPOS = ['ORIGEM_COMPRA', 'NCM', 'TIPO_PRODUTO', 'QUANTIDADE', 'CUSTO', 'CUSTO_INSUMOS', 'VALOR_INVENTARIO', 'VALOR_ESTOQUE', 'VALOR_SEM_DIREITO', 'VALOR_DEVOLVIDO', 'VALOR_BASE', 'DESCRICAO_ESTOQUE', 'MOTIVO', 'ALIQUOTA_PIS', 'ALIQUOTA_COFINS', 'VALOR_PIS', 'VALOR_COFINS', 'SITUACAO', 'COMPRAS'];
const NUMEROS = new Set(['TIPO_PRODUTO', 'QUANTIDADE', 'CUSTO', 'VALOR_INVENTARIO', 'VALOR_ESTOQUE', 'VALOR_SEM_DIREITO', 'VALOR_DEVOLVIDO', 'VALOR_BASE', 'ALIQUOTA_PIS', 'ALIQUOTA_COFINS', 'VALOR_PIS', 'VALOR_COFINS']);
const usuario = (req) => Number(req.userId) || null;
const erro = (tipo, mensagem) => new ErroSpedContrib(tipo, mensagem);
const chave = (l) => `${l.filial}|${l.produto}|${l.origem_compra}`;
const lerLinha = (l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k.toLowerCase(), k === 'CUSTO_INSUMOS' ? (v === null ? null : n(v)) : NUMEROS.has(k) || k === 'FILIAL' || k === 'PRODUTO' || k === 'ID' ? n(v) : v]));

/** Custo por unidade das matérias-primas e embalagens pela estrutura; null se faltar o custo de algum componente. */
function custoDosInsumos(produto, estrutura, custos, abertos = new Set()) {
	const filhos = estrutura.get(produto) || [];
	if (!filhos.length || abertos.has(produto)) return null;
	const caminho = new Set(abertos).add(produto);
	let total = 0;
	for (const f of filhos) {
		const unitario = (estrutura.get(f.produto) || []).length ? custoDosInsumos(f.produto, estrutura, custos, caminho) : custos.get(f.produto);
		if (!(n(unitario) > 0)) return null;
		total += f.quantidade * n(unitario);
	}
	return r7(total);
}

/** Memória de cálculo do estoque das empresas na data, sem gravar. Falta de inventário é erro, com o nome das empresas. */
async function montar(empresas, { regime, data = DATA_ESTOQUE }) {
	const estoques = [];
	const semInventario = [];
	for (const e of empresas) {
		const estoque = await leitura.lerEstoque(e.filial, data);
		if (estoque) estoques.push({ filial: e.filial, ...estoque });
		else semInventario.push(e.nome || e.filial);
	}
	if (semInventario.length) throw erro('invalido', `Falta o inventário encerrado de ${data.split('-').reverse().join('/')}: ${semInventario.join(', ')}. Sem ele não há crédito.`);
	const itens = estoques.flatMap((e) => e.itens);
	if (!itens.length) throw erro('invalido', `O inventário de ${data.split('-').reverse().join('/')} não tem nenhum item com quantidade.`);
	const cadastro = await leitura.lerProdutos([...new Set(itens.map((i) => i.produto))]);
	for (const i of itens) Object.assign(i, cadastro.get(i.produto) || { tipo: 0, ncm: '' });
	const porProduto = new Map();
	for (const i of itens.filter((x) => regras.TIPOS_COM_DIREITO.has(x.tipo))) porProduto.set(i.produto, [...(porProduto.get(i.produto) || []), i]);
	const filiais = empresas.map((e) => e.filial);

	const comprado = (compras) => { const m = new Map(); for (const c of compras) m.set(c.produto, n(m.get(c.produto)) + c.quantidade - c.devolvida); return m; };
	const abaterDevolucoes = async (compras) => {
		if (!compras.length) return;
		const produtos = [...new Set(compras.map((c) => c.produto))];
		const inicio = compras.reduce((menor, c) => (c.data < menor ? c.data : menor), data);
		const devolucoes = [];
		for (const filial of filiais) devolucoes.push(...await leitura.lerDevolucoes(filial, produtos, inicio, data));
		const mapa = regras.devolvidas(devolucoes, compras);
		for (const c of compras) c.devolvida = n(mapa.get(c.id_mvto));
	};
	// Folga de duas vezes na primeira busca: as devoluções ainda não foram abatidas
	const compras = await leitura.lerComprasDoEstoque(filiais, [...porProduto.keys()], data, (recentes) => {
		const total = comprado(recentes);
		return [...porProduto].filter(([p, lista]) => n(total.get(p)) < 2 * lista.reduce((t, i) => t + i.quantidade, 0)).map(([p]) => p);
	});
	await abaterDevolucoes(compras);
	const comprasDe = new Map();
	for (const c of compras) { if (!comprasDe.has(c.produto)) comprasDe.set(c.produto, []); comprasDe.get(c.produto).push(c); }
	const coberturas = new Map([...porProduto].map(([p, lista]) => [p, regras.cobrir(lista, comprasDe.get(p) || [])]));
	const usadas = [...coberturas.values()].flatMap((m) => [...m.values()].flatMap((c) => c.usadas.map((u) => u.compra)));
	await leitura.completarComXml([...new Set(usadas)]);

	// Produto acabado sem compra: sugere o custo pela estrutura, com o custo do inventário de cada componente
	const acabados = [...porProduto].filter(([p, l]) => l[0].tipo === regras.TIPO_ACABADO && !(comprasDe.get(p) || []).length).map(([p]) => p);
	const estrutura = acabados.length && regime === 'CUMULATIVO' ? await leitura.lerEstrutura(acabados) : new Map();
	const custosDe = (filial) => new Map([...itens.filter((i) => i.filial !== filial), ...itens.filter((i) => i.filial === filial)].filter((i) => i.custo > 0).map((i) => [i.produto, i.custo]));
	const custos = new Map(estrutura.size ? filiais.map((f) => [f, custosDe(f)]) : []);

	const linhas = itens.flatMap((i) => regras.montarItem(i, (coberturas.get(i.produto) || new Map()).get(i.filial) || { usadas: [], falta: i.quantidade }, { regime, insumos: estrutura.size ? custoDosInsumos(i.produto, estrutura, custos.get(i.filial)) : null }));
	const avisos = [];
	if (regime === 'CUMULATIVO' && usadas.some((c) => n(c.aliquota_pis) > 0 && !/^3/.test(texto(c.cfop)))) avisos.push('Há compras lançadas com alíquota de PIS e COFINS. O custo do inventário desconta esses valores, mas no regime cumulativo eles fazem parte do custo: confira o custo desses itens.');
	return { inventarios: estoques.map((e) => ({ filial: e.filial, inventario: e.codigo, valor: r2(e.itens.reduce((t, i) => t + r2(i.quantidade * i.custo), 0)) })), linhas, avisos };
}

/** Estoque gravado da pessoa jurídica (cabeçalho) ou null. */
async function cabecalho(raiz, transaction, trava = false) {
	const [c] = await b.consultar(`SELECT ID, RAIZ_CNPJ, FILIAL, DATE_FORMAT(DATA_ESTOQUE, '%Y-%m-%d') DATA_ESTOQUE, REGIME, DATE_FORMAT(COMPETENCIA_ARQUIVO, '%Y-%m-%d') COMPETENCIA_ARQUIVO, SITUACAO, AVISOS, DATA_CALCULO, DATA_FECHAMENTO, USUARIO_FECHAMENTO, DATE_FORMAT(DATA_TRANSMISSAO, '%Y-%m-%d') DATA_TRANSMISSAO
		FROM ${PRI}.sped_contrib_estoque WHERE RAIZ_CNPJ = :raiz${trava ? ' FOR UPDATE' : ''}`, { raiz }, transaction);
	return c || null;
}
const lerItens = async (id, transaction, ids = null) => (await b.consultar(`SELECT * FROM ${PRI}.sped_contrib_estoque_item WHERE ID_ESTOQUE = :id${ids ? ' AND ID IN (:ids)' : ''} ORDER BY FILIAL, PRODUTO, ORIGEM_COMPRA`, { id, ids }, transaction)).map(lerLinha);

/** Cabeçalho travado para gravar; erro se não existe ou está fechado. */
async function aberto(raiz, transaction) {
	const c = await cabecalho(raiz, transaction, true);
	if (!c) throw erro('nao_encontrado', 'O estoque de abertura deste CNPJ ainda não foi calculado.');
	if (c.SITUACAO !== 'ABERTO') throw erro('em_uso', 'O estoque de abertura está fechado. Reabra para mudar.');
	return c;
}

const registrar = (req, id, acao, antes, depois, rotulos = ROTULOS) => auditoria.registrar(req, { tabela: 'sped_contrib_estoque', entidade: 'Estoque de abertura da CBS', registroId: id, acao, antes, depois, rotulos });

/** Calcula e grava a sugestão. corpo = { regime }. Devolve o resumo, com quantos itens conferidos foram mantidos. */
async function calcular(req, filial, corpo = {}) {
	const { raiz, matriz } = await raizLiberada(req, filial);
	const regime = texto(corpo.regime).toUpperCase();
	if (!REGIMES[regime]) throw erro('invalido', 'Escolha o regime do PIS e da COFINS em 31/12/2026.');
	const empresas = await lerEstabelecimentos(matriz);
	if (texto(empresas[0].REGIME_TRIBUT) !== 'N') throw erro('invalido', 'O crédito é só das empresas do regime regular da CBS. Esta empresa está no Simples Nacional.');
	const anterior = await cabecalho(raiz);
	if (anterior && anterior.SITUACAO !== 'ABERTO') throw erro('em_uso', 'O estoque de abertura está fechado. Reabra para calcular de novo.');
	const { inventarios, linhas, avisos } = await montar(empresas.map((e) => ({ filial: n(e.FILIAL), nome: texto(e.NOME_FANTASIA) || texto(e.RAZAO_SOCIAL) })), { regime });
	const agora = new Date();
	const saida = await b.emTransacao(null, async (transaction) => {
		let id = anterior && (await aberto(raiz, transaction)).ID;
		if (!id) id = await b.inserir(`INSERT INTO ${PRI}.sped_contrib_estoque (RAIZ_CNPJ, FILIAL, DATA_ESTOQUE, REGIME, COMPETENCIA_ARQUIVO, SITUACAO, ID_USUARIO, DATA_INCLUSAO) VALUES (:raiz, :matriz, :data, :regime, :mes, 'ABERTO', :usuario, :agora)`, { raiz, matriz, data: DATA_ESTOQUE, regime, mes: MES_SUGERIDO, usuario: usuario(req), agora }, transaction);
		await b.executar(`UPDATE ${PRI}.sped_contrib_estoque SET FILIAL = :matriz, REGIME = :regime, AVISOS = :avisos, DATA_CALCULO = :agora, ID_USUARIO = :usuario WHERE ID = :id`, { matriz, regime, avisos: avisos.length ? JSON.stringify(avisos) : null, agora, usuario: usuario(req), id }, transaction);
		await b.executar(`DELETE FROM ${PRI}.sped_contrib_estoque_filial WHERE ID_ESTOQUE = :id`, { id }, transaction);
		for (const i of inventarios) await b.inserir(`INSERT INTO ${PRI}.sped_contrib_estoque_filial (ID_ESTOQUE, FILIAL, INVENTARIO, VALOR) VALUES (:id, :filial, :inventario, :valor)`, { id, ...i }, transaction);

		// Mudou o regime: a conferência antiga não vale mais
		const gravados = anterior ? await lerItens(id, transaction) : [];
		const conferidos = new Map(anterior && anterior.REGIME === regime ? gravados.filter((l) => l.situacao === 'CONFERIDO').map((l) => [chave(l), l]) : []);
		const igual = (a, l) => Math.abs(a.quantidade - l.quantidade) < 1e-6 && Math.abs(a.custo - l.custo) < 1e-6;
		const novas = linhas.filter((l) => !conferidos.has(chave(l)) || !igual(conferidos.get(chave(l)), l));
		const mantidos = linhas.filter((l) => !novas.includes(l)).map((l) => conferidos.get(chave(l)).id);
		await b.executar(`DELETE FROM ${PRI}.sped_contrib_estoque_item WHERE ID_ESTOQUE = :id${mantidos.length ? ' AND ID NOT IN (:mantidos)' : ''}`, { id, mantidos }, transaction);
		for (let i = 0; i < novas.length; i += LOTE) {
			const lote = novas.slice(i, i + LOTE);
			const repl = { id };
			const valores = lote.map((l, k) => {
				CAMPOS.forEach((c) => { repl[`${c}_${k}`] = c === 'COMPRAS' ? JSON.stringify(l.compras) : l[c.toLowerCase()] ?? null; });
				Object.assign(repl, { [`f${k}`]: l.filial, [`p${k}`]: l.produto });
				return `(:id, :f${k}, :p${k}, ${CAMPOS.map((c) => `:${c}_${k}`).join(', ')})`;
			});
			await b.executar(`INSERT INTO ${PRI}.sped_contrib_estoque_item (ID_ESTOQUE, FILIAL, PRODUTO, ${CAMPOS.join(', ')}) VALUES ${valores.join(', ')}`, repl, transaction);
		}
		// A devolução já somada sai junto com o item refeito: quem calculou precisa somar de novo
		const refazer_devolucoes = gravados.some((l) => l.valor_devolvido > 0 && !mantidos.includes(l.id));
		return { id, mantidos: mantidos.length, refazer_devolucoes, resumo: regras.resumir(await lerItens(id, transaction)) };
	});
	await registrar(req, saida.id, anterior ? 'A' : 'I', anterior ? { REGIME: anterior.REGIME, CALCULO: null } : null, { REGIME: regime, CALCULO: `${linhas.length} itens` }, { ...ROTULOS, CALCULO: 'Cálculo' });
	return { ...saida, avisos };
}

/**
 * Nova situação de um item conferido. mudanca (só o que vier muda) = { com_direito: 'S' | 'N', descricao_estoque, valor_sem_direito,
 * motivo, custo_insumos, valor_pis, valor_cofins, aliquota_pis, aliquota_cofins, observacao }. Devolve { linha, erros }.
 */
function aplicarMudanca(atual, mudanca, regime) {
	const erros = [];
	const l = { ...atual };
	const veio = (c) => mudanca[c] !== undefined && mudanca[c] !== null && texto(mudanca[c]) !== '';
	const numero = (c, rotulo) => { const v = Number(mudanca[c]); if (!(v >= 0)) erros.push(`${rotulo}: informe um valor válido.`); return n(v); };
	if (mudanca.descricao_estoque !== undefined) l.descricao_estoque = texto(mudanca.descricao_estoque).toUpperCase() || null;
	if (l.descricao_estoque) {
		if (!REGIMES[regime].descricoes.includes(l.descricao_estoque)) erros.push('Esta descrição do estoque não vale para o regime escolhido.');
		else if (!!DESCRICOES[l.descricao_estoque].importado !== (l.origem_compra === 'IMPORTACAO')) erros.push('A descrição do estoque não combina com a origem: nacionais e importados são separados.');
	}
	const semInsumos = l.motivo === 'INFORMAR_INSUMOS';
	if (veio('custo_insumos')) {
		l.custo_insumos = numero('custo_insumos', 'Custo de matéria-prima e embalagem');
		if (l.tipo_produto !== regras.TIPO_ACABADO) erros.push('O custo de matéria-prima e embalagem é só do produto acabado.');
		if (l.custo_insumos > l.custo) erros.push('O custo de matéria-prima e embalagem não pode passar do custo do inventário.');
	}
	const direito = veio('com_direito') ? texto(mudanca.com_direito).toUpperCase() === 'S' : null;
	const usaInsumos = l.tipo_produto === regras.TIPO_ACABADO && n(l.custo_insumos) > 0;
	if (direito && semInsumos && !usaInsumos) erros.push('Informe o custo de matéria-prima e embalagem do produto acabado.');
	l.valor_estoque = usaInsumos ? r2(l.quantidade * l.custo_insumos) : l.valor_inventario;
	if (veio('valor_sem_direito')) l.valor_sem_direito = r2(numero('valor_sem_direito', 'Valor sem direito'));
	else if (direito === true) l.valor_sem_direito = 0;
	else if (direito === false) l.valor_sem_direito = l.valor_estoque;
	else l.valor_sem_direito = Math.min(l.valor_sem_direito, l.valor_estoque);
	if (l.valor_sem_direito > l.valor_estoque) erros.push('O valor sem direito não pode passar do valor do estoque.');
	const comBase = l.valor_estoque - l.valor_sem_direito > 0;
	if (comBase && !l.descricao_estoque) erros.push('Escolha a descrição do estoque.');
	if (l.valor_sem_direito > 0) {
		if (veio('motivo')) l.motivo = texto(mudanca.motivo).toUpperCase();
		l.motivo = l.motivo || 'OUTRO';
		if (!MOTIVOS[l.motivo]) erros.push('Motivo inválido.');
	} else l.motivo = null;
	if (l.origem_compra === 'IMPORTACAO') {
		for (const [c, rotulo] of [['valor_pis', 'PIS pago'], ['valor_cofins', 'COFINS paga'], ['aliquota_pis', 'Alíquota do PIS'], ['aliquota_cofins', 'Alíquota da COFINS']]) if (veio(c)) l[c] = numero(c, rotulo);
		if (comBase && !(l.valor_pis > 0 && l.valor_cofins > 0 && l.aliquota_pis > 0 && l.aliquota_cofins > 0)) erros.push('Informe o PIS e a COFINS pagos na importação, com as alíquotas sem o adicional.');
	}
	if (mudanca.observacao !== undefined) l.observacao = texto(mudanca.observacao).slice(0, 255) || null;
	return { linha: { ...regras.completar(l), situacao: 'CONFERIDO' }, erros: [...new Set(erros)] };
}

const GRAVADOS = ['DESCRICAO_ESTOQUE', 'CUSTO_INSUMOS', 'VALOR_ESTOQUE', 'VALOR_SEM_DIREITO', 'VALOR_DEVOLVIDO', 'VALOR_BASE', 'MOTIVO', 'ALIQUOTA_PIS', 'ALIQUOTA_COFINS', 'VALOR_PIS', 'VALOR_COFINS', 'SITUACAO', 'OBSERVACAO'];
const paraBanco = (l) => Object.fromEntries(GRAVADOS.map((c) => [c, l[c.toLowerCase()] ?? null]));
const gravarItem = (l, req, transaction) => b.executar(`UPDATE ${PRI}.sped_contrib_estoque_item SET ${GRAVADOS.map((c) => `${c} = :${c}`).join(', ')}, ID_USUARIO = :usuario, DATA_ALTERACAO = :agora WHERE ID = :id`, { ...paraBanco(l), usuario: usuario(req), agora: new Date(), id: l.id }, transaction);

/** Confere um ou vários itens, todos ou nenhum. */
async function conferirItens(req, filial, ids, mudanca = {}) {
	const { raiz } = await raizLiberada(req, filial);
	const codigos = [...new Set((Array.isArray(ids) ? ids : [ids]).map(Number).filter((x) => x > 0))];
	if (!codigos.length) throw erro('invalido', 'Escolha pelo menos um item.');
	if (codigos.length > MAXIMO_CONFERENCIA) throw erro('invalido', `São ${codigos.length} itens. Confira até ${MAXIMO_CONFERENCIA} por vez: use os filtros.`);
	const doItem = ['valor_sem_direito', 'custo_insumos', 'valor_pis', 'valor_cofins'].filter((c) => mudanca[c] !== undefined && texto(mudanca[c]) !== '');
	if (codigos.length > 1 && doItem.length) throw erro('invalido', 'Valores e custos são informados em um item por vez.');
	const { id, pares } = await b.emTransacao(null, async (transaction) => {
		const c = await aberto(raiz, transaction);
		const atuais = [];
		for (const lote of lotes(codigos)) atuais.push(...await lerItens(c.ID, transaction, lote));
		if (atuais.length !== codigos.length) throw erro('nao_encontrado', 'Algum item não existe mais. Atualize a lista.');
		const novos = atuais.map((a) => ({ a, ...aplicarMudanca(a, mudanca, c.REGIME) }));
		const falhas = novos.filter((x) => x.erros.length);
		if (falhas.length) throw erro('invalido', falhas.slice(0, 10).map((x) => `Produto ${x.a.produto}: ${x.erros.join(' ')}`).join(' ') + (falhas.length > 10 ? ` E mais ${falhas.length - 10} itens.` : ''));
		for (const x of novos) await gravarItem(x.linha, req, transaction);
		return { id: c.ID, pares: novos };
	});
	if (pares.length > MAXIMO_NO_LOG) {
		await registrar(req, id, 'A', { CONFERENCIA: null }, { CONFERENCIA: `${pares.length} itens conferidos de uma vez${texto(mudanca.observacao) ? `: ${texto(mudanca.observacao)}` : ''}` }, { CONFERENCIA: 'Conferência' });
		return { alterados: pares.length };
	}
	const resumo = (l) => `${DESCRICOES[l.descricao_estoque] ? DESCRICOES[l.descricao_estoque].nome : 'Fora do arquivo'}, base ${l.valor_base.toFixed(2)}${l.motivo ? `, ${MOTIVOS[l.motivo]}` : ''}${l.observacao ? ` (${l.observacao})` : ''}`;
	const nome = (l) => `Produto ${l.produto}, empresa ${l.filial}${l.origem_compra === 'IMPORTACAO' ? ', importado' : ''}`;
	await registrar(req, id, 'A', Object.fromEntries(pares.map(({ a }) => [nome(a), `${resumo(a)}${a.situacao === 'CONFERIDO' ? '' : ' [sugestão]'}`])), Object.fromEntries(pares.map(({ linha }) => [nome(linha), resumo(linha)])), {});
	return { alterados: pares.length };
}

/** Soma ao valor sem direito o que foi devolvido ao fornecedor desde 01/01/2027 (decisão 12). ate = 'AAAA-MM-DD'. */
async function somarDevolucoes(req, filial, ate) {
	if (!/^2027-0[1-6]-\d{2}$/.test(texto(ate))) throw erro('invalido', 'Informe a data final das devoluções, de janeiro a junho de 2027.');
	const { raiz, filiais } = await raizLiberada(req, filial);
	const { id, antes, depois } = await b.emTransacao(null, async (transaction) => {
		const c = await aberto(raiz, transaction);
		const itens = await lerItens(c.ID, transaction);
		const quantidades = new Map();
		for (const f of filiais) {
			const produtos = [...new Set(itens.filter((i) => i.filial === f).map((i) => i.produto))];
			for (const d of produtos.length ? await leitura.lerDevolucoes(f, produtos, '2027-01-01', ate) : []) {
				// Só a devolução do que estava no estoque: a nota de compra referenciada é uma das que cobrem o item
				const notas = [d.nota_item, d.nota_cabecalho, ...(d.notas_referidas || [])].map(n).filter((x) => x > 0);
				const alvo = itens.find((i) => i.filial === f && i.produto === d.produto && JSON.parse(i.compras || '[]').some((x) => notas.includes(n(x.nota))));
				if (alvo) quantidades.set(alvo.id, n(quantidades.get(alvo.id)) + d.quantidade);
			}
		}
		const [era, ficou] = [{}, {}];
		for (const i of itens) {
			const unitario = i.quantidade > 0 ? i.valor_estoque / i.quantidade : 0;
			const devolvido = Math.min(r2(n(quantidades.get(i.id)) * unitario), r2(i.valor_estoque - i.valor_sem_direito));
			if (devolvido === i.valor_devolvido) continue;
			// Importado: o PIS e a COFINS pagos caem na mesma proporção da base
			const base = r2(i.valor_estoque - i.valor_sem_direito - devolvido);
			const parte = i.origem_compra === 'IMPORTACAO' && i.valor_base > 0 ? base / i.valor_base : 1;
			await gravarItem(regras.completar({ ...i, valor_devolvido: devolvido, valor_pis: r2(i.valor_pis * parte), valor_cofins: r2(i.valor_cofins * parte) }), req, transaction);
			era[`Produto ${i.produto}, empresa ${i.filial}`] = i.valor_devolvido.toFixed(2);
			ficou[`Produto ${i.produto}, empresa ${i.filial}`] = devolvido.toFixed(2);
		}
		return { id: c.ID, antes: era, depois: ficou };
	});
	if (Object.keys(depois).length) await registrar(req, id, 'A', antes, depois, Object.fromEntries(Object.keys(depois).map((k) => [k, `Devolvido: ${k}`])));
	return { alterados: Object.keys(depois).length };
}

/** Fecha: nada fica para conferir, e o mês do arquivo é de janeiro a junho de 2027. */
async function fechar(req, filial, competencia) {
	const { raiz } = await raizLiberada(req, filial);
	const mes = /^\d{4}-\d{2}/.test(texto(competencia)) ? `${texto(competencia).slice(0, 7)}-01` : '';
	if (!MESES.includes(mes)) throw erro('invalido', 'Escolha o mês do arquivo, de janeiro a junho de 2027.');
	const c = await b.emTransacao(null, async (transaction) => {
		const atual = await aberto(raiz, transaction);
		const resumo = regras.resumir(await lerItens(atual.ID, transaction));
		if (resumo.conferir) throw erro('em_uso', `Ainda há ${resumo.conferir} ${resumo.conferir === 1 ? 'item' : 'itens'} para conferir.`);
		if (!resumo.credito) throw erro('invalido', 'Nenhum item tem direito ao crédito: não há o que fechar.');
		await b.executar(`UPDATE ${PRI}.sped_contrib_estoque SET SITUACAO = 'FECHADO', COMPETENCIA_ARQUIVO = :mes, DATA_FECHAMENTO = :agora, USUARIO_FECHAMENTO = :usuario WHERE ID = :id`, { mes, agora: new Date(), usuario: usuario(req), id: atual.ID }, transaction);
		return { ...atual, resumo };
	});
	await registrar(req, c.ID, 'A', { SITUACAO: 'ABERTO', COMPETENCIA_ARQUIVO: c.COMPETENCIA_ARQUIVO }, { SITUACAO: 'FECHADO', COMPETENCIA_ARQUIVO: mes });
	return { id: c.ID, competencia: mes, resumo: c.resumo };
}

/** Reabre, só enquanto o arquivo não foi marcado como transmitido. */
async function reabrir(req, filial) {
	const { raiz } = await raizLiberada(req, filial);
	const id = await b.emTransacao(null, async (transaction) => {
		const c = await cabecalho(raiz, transaction, true);
		if (!c) throw erro('nao_encontrado', 'O estoque de abertura deste CNPJ ainda não foi calculado.');
		if (c.DATA_TRANSMISSAO) throw erro('em_uso', 'O arquivo com o estoque de abertura já foi transmitido: não é possível reabrir.');
		if (c.SITUACAO !== 'FECHADO') throw erro('em_uso', 'O estoque de abertura já está aberto.');
		await b.executar(`UPDATE ${PRI}.sped_contrib_estoque SET SITUACAO = 'ABERTO', DATA_FECHAMENTO = NULL, USUARIO_FECHAMENTO = NULL WHERE ID = :id`, { id: c.ID }, transaction);
		return c.ID;
	});
	await registrar(req, id, 'A', { SITUACAO: 'FECHADO' }, { SITUACAO: 'ABERTO' });
	return { id };
}

/** Cabeçalho, inventários e totais (sem a lista dos itens). */
async function consultar(req, filial) {
	const { raiz } = await raizLiberada(req, filial);
	const c = await cabecalho(raiz);
	if (!c) return null;
	const inventarios = await b.consultar(`SELECT FILIAL filial, INVENTARIO inventario, VALOR valor FROM ${PRI}.sped_contrib_estoque_filial WHERE ID_ESTOQUE = :id ORDER BY FILIAL`, { id: c.ID });
	return { id: n(c.ID), data_estoque: c.DATA_ESTOQUE, regime: c.REGIME, competencia: c.COMPETENCIA_ARQUIVO, situacao: c.SITUACAO, transmitido_em: c.DATA_TRANSMISSAO, calculado_em: c.DATA_CALCULO, fechado_em: c.DATA_FECHAMENTO, avisos: JSON.parse(c.AVISOS || '[]'), inventarios: inventarios.map((i) => ({ filial: n(i.filial), inventario: n(i.inventario), valor: n(i.valor) })), resumo: regras.resumir(await lerItens(c.ID)) };
}

module.exports = { cabecalho, montar, custoDosInsumos, aplicarMudanca, calcular, conferirItens, somarDevolucoes, fechar, reabrir, consultar };
