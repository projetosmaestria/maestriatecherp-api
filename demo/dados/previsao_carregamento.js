// PPCP > Previsão de carregamento (recurso exclusivo; no demo pelo SCHEMA=demo do front): pedidos fictícios de
// comunicação visual para os prints da wiki. Tudo fictício (empresas, marcas e cidades inventadas):
//   - grupo "Comunicação visual" com os subgrupos (tipos do item) Fachada, Totem, Letreiro, Pórtico, Adesivo recortado
//     e Placa interna; produtos marcados com NUM_ORIGINAL PVC-*; insumos são produtos do demo (buchas, tintas);
//   - redes (dealers) "Rede Auto Prime", "Concessionárias Vale Sul" e "Banco Horizonte"; clientes fictícios em SP, PR,
//     SC, MG e GO (regiões diferentes);
//   - projetos pela API com as datas de VT, survey e projeto (um com o survey pendente);
//   - 5 pedidos (ID_INTERNA PVC-20x) com OPs, etapas do roteiro e a etapa CARREGAMENTO apontadas:
//       PVC-201 itens carregados, concluído e pendente (projeto completo)
//       PVC-202 survey pendente: itens "aguardando informações"
//       PVC-203 sem projeto e um item ainda sem OP
//       PVC-204 tudo carregado
//       PVC-205 em produção com a data programada vencida
//       PVC-206 e PVC-207 programados no mês seguinte (faixa de mês na planilha de carregamento), um item com OP sem
//               roteiro ("Sem roteiro" na etapa atual)
//   - edição na grid pela API (histórico real): data programada do 1º item do PVC-205 alterada duas vezes e o survey
//     do projeto do PVC-201 alterado uma vez (ícone de histórico e "Prazo original");
//   - cores da marca (planilha de carregamento) em "Rede Auto Prime" e "Concessionárias Vale Sul", pela API (com
//     histórico); "Banco Horizonte" fica sem cor (cinza padrão).
// Rodar depois de dados/ppcp.js. Sozinho: node demo/dados/previsao_carregamento.js (refaz só o que este módulo criou).
const u = require('./util');

const PREFIXO = () => process.env.DEMO_PREFIX || 'demo';
const PROJETOS = ['Fachada Auto Prime Centro', 'Showroom Vale Sul Joinville', 'Agência Horizonte Savassi', 'Loja Auto Prime Goiânia', 'Reforma Vale Sul Londrina', 'Ampliação Auto Prime Campinas'];
// Cores da marca de cada rede (cabeçalho do bloco na planilha de carregamento); sem cor = cinza padrão
const CORES_REDE = { 'Rede Auto Prime': ['#C00000', '#FFFFFF'], 'Concessionárias Vale Sul': ['#1F4E79', '#FFFFFF'] };
// Dias de hoje até o primeiro dia do mês seguinte (datas que caem no outro mês, para a faixa de mês da planilha)
function diasAteProximoMes() {
	const hoje = new Date(`${u.dia(0)}T12:00:00`);
	const primeiro = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1, 12);
	return Math.round((primeiro - hoje) / 86400000);
}

async function colunas(banco, tabela) {
	return (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND EXTRA NOT LIKE '%auto_increment%'`,
		[`${PREFIXO()}_${banco}`, tabela])).map((l) => l.c);
}

/** Cópia de uma linha com campos trocados (INSERT ... SELECT): devolve o código novo. */
async function copiar(banco, tabela, chave, id, trocas) {
	const cols = await colunas(banco, tabela);
	const valores = [];
	const select = cols.map((c) => {
		if (!(c in trocas)) return `\`${c}\``;
		valores.push(trocas[c]);
		return '?';
	});
	valores.push(id);
	const r = await u.sql(`INSERT INTO ${u.T(banco, tabela)} (${cols.map((c) => `\`${c}\``).join(',')}) SELECT ${select.join(',')} FROM ${u.T(banco, tabela)} WHERE \`${chave}\` = ?`, valores);
	return r.insertId;
}

async function limpar() {
	const T = u.T;
	const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE ID_INTERNA LIKE 'PVC-2%'`)).map((l) => l.c);
	const ops = (await u.sql(`SELECT CODIGO c FROM ${T('producao', 'producoes')} WHERE LOTE LIKE 'PVC-%'`)).map((l) => l.c);
	if (ops.length) {
		await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'producoes' AND REGISTRO_ID IN (?)`, [ops.map(String)]).catch(() => {});
		for (const t of ['ajuste_empenho', 'ped_prod', 'operacao_producao', 'apontamento']) await u.sql(`DELETE FROM ${T('producao', t)} WHERE PRODUCAO IN (?)`, [ops]);
		await u.sql(`DELETE FROM ${T('producao', 'producoes')} WHERE CODIGO IN (?)`, [ops]);
	}
	if (pedidos.length) {
		await u.sql(`DELETE FROM ${T('producao', 'ped_prod')} WHERE PEDIDO IN (?)`, [pedidos]);
		await u.sql(`DELETE FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO IN (?)`, [pedidos]);
		await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (?)`, [pedidos]);
	}
	const projetos = (await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO IN (?)`, [PROJETOS])).map((l) => l.c);
	if (projetos.length) {
		await u.sql(`DELETE FROM ${T('publico', 'projeto')} WHERE ID_PROJETO IN (?)`, [projetos]);
		await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'projeto' AND REGISTRO_ID IN (?)`, [projetos.map(String)]).catch(() => {});
	}
	await u.sql(`DELETE FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL LIKE 'PVC-%'`);
	await u.sql(`DELETE FROM ${T('publico', 'cad_clie')} WHERE OBSERVACOES = 'demo:previsao_carregamento'`).catch(() => {});
}

async function gerar(ctx) {
	const T = u.T;
	await u.prepararApi();
	await limpar();

	// Grupo e subgrupos (tipos do item)
	let [grupo] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_pgru')} WHERE NOME = 'Comunicação visual'`);
	if (!grupo) {
		const [m] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_pgru')} ORDER BY CODIGO LIMIT 1`);
		const [prox] = await u.sql(`SELECT MAX(CODIGO) + 1 n FROM ${T('publico', 'cad_pgru')}`);
		await copiar('publico', 'cad_pgru', 'CODIGO', m.c, { CODIGO: prox.n, NOME: 'Comunicação visual' });
		grupo = { c: prox.n };
	}
	const TIPOS = ['Fachada', 'Totem', 'Letreiro', 'Pórtico', 'Adesivo recortado', 'Placa interna'];
	const sub = {};
	for (const [i, nome] of TIPOS.entries()) {
		let [s] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'subgrupos')} WHERE COD_GRUPO = ? AND DESCRICAO = ?`, [grupo.c, nome]);
		if (!s) {
			await u.inserir('publico', 'subgrupos', [{ COD_GRUPO: grupo.c, CODIGO: i + 1, DESCRICAO: nome, ATIVO: 'S', DATA_CADASTRO: u.dia(-30) }]);
			s = { c: i + 1 };
		}
		sub[nome] = s.c;
	}

	// Produtos fictícios (cópia de um produto fabricado do demo)
	const [modeloProduto] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO LIKE 'Grade de proteção para janela%' LIMIT 1`);
	if (!modeloProduto) {
		if (ctx) ctx.avisos.push('Previsão de carregamento: rode antes dados/ppcp.js (etapa ignorada).');
		return { ignorado: true };
	}
	// [referência, descrição, tipo, preço de venda]
	const PRODUTOS = [
		['PVC-FAC1', 'Fachada em ACM prata 6,00 x 1,20 m', 'Fachada', 18500],
		['PVC-FAC2', 'Fachada iluminada em ACM preto 8,40 x 1,50 m', 'Fachada', 26900],
		['PVC-TOT1', 'Totem luminoso dupla face 5,00 m', 'Totem', 14800],
		['PVC-LET1', 'Letreiro em acrílico com LED 3,20 x 0,60 m', 'Letreiro', 6900],
		['PVC-POR1', 'Pórtico de entrada em estrutura metálica 4,00 x 3,20 m', 'Pórtico', 21500],
		['PVC-ADE1', 'Adesivo recortado jateado para vidro (m²)', 'Adesivo recortado', 189],
		['PVC-PLA1', 'Placa de sinalização interna em PS 0,40 x 0,20 m', 'Placa interna', 85],
	];
	const prod = {};
	const preco = Object.fromEntries(PRODUTOS.map(([ref, , , valor]) => [ref, valor]));
	for (const [ref, descricao, tipo] of PRODUTOS) {
		prod[ref] = await copiar('publico', 'cad_prod', 'CODIGO', modeloProduto.c, { DESCRICAO: descricao, NUM_ORIGINAL: ref, GRUPO: grupo.c, SUBGRUPO: sub[tipo] });
	}
	const insumos = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO REGEXP 'Bucha|Tinta acrílica premium fosca Branco|Parafuso|Fita' AND NUM_ORIGINAL NOT LIKE 'PVC-%' ORDER BY CODIGO LIMIT 4`)).map((l) => l.c);

	// Redes (dealers) e clientes fictícios
	const redes = {};
	for (const nome of ['Rede Auto Prime', 'Concessionárias Vale Sul', 'Banco Horizonte']) {
		let [r] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'redes_grupos')} WHERE NOME = ?`, [nome]);
		if (!r) r = { c: await u.inserir('publico', 'redes_grupos', [{ NOME: nome, ATIVO: 'S', DATA_CADASTRO: u.dia(-60) }]) };
		redes[nome] = r.c;
		// Cores pela API (o histórico da rede mostra a alteração)
		const [atual] = await u.sql(`SELECT COR_FUNDO f, COR_TEXTO t FROM ${T('publico', 'redes_grupos')} WHERE CODIGO = ?`, [r.c]);
		if (CORES_REDE[nome] && !(atual.f === CORES_REDE[nome][0] && atual.t === CORES_REDE[nome][1])) {
			const [fundo, texto] = CORES_REDE[nome];
			await u.api('PUT', `/rede_grupo/${r.c}`, { nome, email: '', centro_custo_id: null, ativo: 'S', cor_fundo: fundo, cor_texto: texto });
		}
	}
	const [modeloCliente] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE CODIGO = 2`);
	const CLIENTES = [
		['Auto Prime Veículos Campinas Ltda', 'Auto Prime Campinas', 'Campinas', 'SP', 'Rede Auto Prime'],
		['Vale Sul Automóveis Joinville Ltda', 'Vale Sul Joinville', 'Joinville', 'SC', 'Concessionárias Vale Sul'],
		['Banco Horizonte S.A. - Agência Savassi', 'Horizonte Savassi', 'Belo Horizonte', 'MG', 'Banco Horizonte'],
		['Auto Prime Goiás Comércio de Veículos Ltda', 'Auto Prime Goiânia', 'Goiânia', 'GO', 'Rede Auto Prime'],
		['Vale Sul Veículos Londrina Ltda', 'Vale Sul Londrina', 'Londrina', 'PR', 'Concessionárias Vale Sul'],
	];
	const cli = [];
	for (const [nome, apelido, cidade, uf, rede] of CLIENTES) {
		cli.push(await copiar('publico', 'cad_clie', 'CODIGO', modeloCliente.c, {
			NOME: nome, APELIDO: apelido, CIDADE: cidade, ESTADO: uf, REDE_GRUPO: redes[rede], CNPJ: '', CPF: '', OBSERVACOES: 'demo:previsao_carregamento',
		}).catch(async () => copiar('publico', 'cad_clie', 'CODIGO', modeloCliente.c, { NOME: nome, APELIDO: apelido, CIDADE: cidade, ESTADO: uf, REDE_GRUPO: redes[rede], OBSERVACOES: 'demo:previsao_carregamento' })));
	}

	// Projetos pela API (histórico real), com as datas da implantação
	const projeto = async (descricao, cliente, vt, survey, proj) => (await u.api('POST', '/projeto', {
		descricao, status_id: await require('./projetos').statusProjeto(), ativo: 'S', cliente_id: cliente, data_inicio_estimado: u.dia(-40), data_fim_estimado: u.dia(30),
		data_visita_tecnica: vt, data_survey: survey, data_projeto: proj,
	})).id_projeto;
	const pj = [
		await projeto(PROJETOS[0], cli[0], u.dia(-35), u.dia(-30), u.dia(-22)),
		await projeto(PROJETOS[1], cli[1], u.dia(-12), '', ''),
		null,
		await projeto(PROJETOS[3], cli[3], u.dia(-50), u.dia(-45), u.dia(-38)),
		await projeto(PROJETOS[4], cli[4], u.dia(-20), u.dia(-16), u.dia(-10)),
		await projeto(PROJETOS[5], cli[0], u.dia(-8), u.dia(-5), u.dia(-2)),
	];
	const mes = diasAteProximoMes();

	// Pedidos (cópia do cabeçalho e de um item de um pedido de venda aprovado do demo)
	const [modeloPedido] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE TIPO = '1' AND SITUACAO = 'AI' AND ID_INTERNA NOT LIKE 'PVC-%' AND ID_INTERNA NOT LIKE 'OPD-%' ORDER BY CODIGO LIMIT 1`);
	const [modeloItem] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ? ORDER BY SEQUENCIA LIMIT 1`, [modeloPedido.c]);
	// [produto, quantidade, unidade, situação da OP: carregado | concluido | producao | sem_roteiro | sem_op, dias até a data programada]
	const PEDIDOS = [
		{ marca: 'PVC-201', cliente: 0, projeto: 0, dias: -18, itens: [['PVC-FAC1', 1, 'UN', 'carregado', -4], ['PVC-TOT1', 1, 'UN', 'carregado', -4], ['PVC-LET1', 2, 'UN', 'concluido', 2], ['PVC-ADE1', 6.5, 'M2', 'producao', 5]] },
		{ marca: 'PVC-202', cliente: 1, projeto: 1, dias: -10, itens: [['PVC-FAC2', 1, 'UN', 'producao', 8], ['PVC-POR1', 1, 'UN', 'producao', 10], ['PVC-PLA1', 12, 'UN', 'concluido', 3]] },
		{ marca: 'PVC-203', cliente: 2, projeto: 2, dias: -6, itens: [['PVC-LET1', 1, 'UN', 'producao', 12], ['PVC-ADE1', 3.2, 'M2', 'sem_op', null]] },
		{ marca: 'PVC-204', cliente: 3, projeto: 3, dias: -30, itens: [['PVC-FAC1', 2, 'UN', 'carregado', -8], ['PVC-TOT1', 1, 'UN', 'carregado', -8], ['PVC-PLA1', 20, 'UN', 'carregado', -9]] },
		{ marca: 'PVC-205', cliente: 4, projeto: 4, dias: -14, itens: [['PVC-POR1', 1, 'UN', 'producao', -3], ['PVC-LET1', 1, 'UN', 'producao', -2], ['PVC-FAC2', 1, 'UN', 'concluido', -1]] },
		// Mês seguinte: faixa do mês na planilha de carregamento
		{ marca: 'PVC-206', cliente: 0, projeto: 5, dias: -5, itens: [['PVC-FAC2', 1, 'UN', 'producao', mes], ['PVC-TOT1', 2, 'UN', 'producao', mes], ['PVC-PLA1', 8, 'UN', 'sem_roteiro', mes + 2]] },
		{ marca: 'PVC-207', cliente: 2, projeto: 2, dias: -3, itens: [['PVC-POR1', 1, 'UN', 'producao', mes + 1], ['PVC-ADE1', 4.5, 'M2', 'producao', mes + 1]] },
	];
	const ETAPAS = ['Corte e dobra', 'Montagem da estrutura', 'Pintura e acabamento', 'Elétrica e testes', 'CARREGAMENTO'];
	const pedidos = {};
	let ops = 0;
	for (const p of PEDIDOS) {
		const pedido = await copiar('principal', 'cad_orca', 'CODIGO', modeloPedido.c, {
			CLIENTE: cli[p.cliente], FILIAL: 1, SITUACAO: 'AI', TIPO: '1', ID_INTERNA: p.marca, ID_PROJETO: pj[p.projeto] || 0,
			DATA_PEDIDO: u.dia(p.dias), DATA_CADASTRO: u.dia(p.dias), PREVISAO_ENTREGA: u.dia(15),
		});
		pedidos[p.marca] = pedido;
		let totalPedido = 0;
		for (const [i, [ref, qtd, unidade, situacao, dias]] of p.itens.entries()) {
			// Preço do produto e total do item (o item copiado trazia o unitário e o total do modelo)
			const totalItem = Math.round(qtd * preco[ref] * 100) / 100;
			totalPedido += totalItem;
			await copiar('principal', 'pro_orca', 'CODIGO', modeloItem.c, {
				ORCAMENTO: pedido, SEQUENCIA: i + 1, PRODUTO: prod[ref], QUANTIDADE: qtd, UNIDADE: unidade, QTDE_FATURADA: 0, QTDE_SEPARADA: 0, QTDE_MOV: 0,
				AMBIENTE: 0, CONTATO_ID: null, COMPLEMENTO: '',
				UNITARIO: preco[ref], UNIT_ORIG: preco[ref], PRECO_TABELA: preco[ref], DESCONTO: 0, TOTAL_LIQ: totalItem,
			});
			if (situacao === 'sem_op') continue;
			const op = await u.inserir('producao', 'producoes', [{
				PRODUTO: prod[ref], QUANTIDADE: qtd, LOTE: `PVC-${p.marca.slice(4)}-${i + 1}`, INICIO: `${u.dia(p.dias + 2)} 08:00:00`, PREVISAO: `${u.dia(dias)} 17:00:00`,
				URGENTE: 'N', OBSERVACOES: situacao === 'producao' && i === 0 ? 'Aguardando chegada do ACM.' : '', SITUACAO: situacao === 'carregado' ? 'E' : 'A',
				TERMINO: situacao === 'carregado' ? `${u.dia(dias)} 16:00:00` : '1899-12-30 00:00:00', FILIAL: 1,
			}]);
			ops += 1;
			await u.inserir('producao', 'ped_prod', [{ PRODUCAO: op, PEDIDO: pedido, ITEM: null, QUANTIDADE: qtd }]);
			for (const [s, etapa] of (situacao === 'sem_roteiro' ? [] : ETAPAS.entries())) {
				const carregamento = etapa === 'CARREGAMENTO';
				const feita = situacao === 'carregado' || (situacao === 'concluido' && !carregamento) || (situacao === 'producao' && s <= i % 3);
				const opp = await u.inserir('producao', 'operacao_producao', [{ PRODUCAO: op, SEQUENCIA: s + 1, CODIGO_OP: s + 1, DESCRICAO: etapa, SITUACAO: feita ? 'FINALIZADA' : 'NÃO INICIADA' }]);
				await u.inserir('producao', 'apontamento', [{
					PRODUCAO: op, PRIORIDADE: s + 1, COD_BARRAS: `PVC${op}${s + 1}`, SITUACAO: feita ? 'FINALIZADO' : 'NAO INICIADA', OPERACAO_PRODUCAO_ID: opp,
					...(feita ? { DATA_INICIO: u.dia(dias - 1), DATA_TERMINO: u.dia(carregamento ? dias : dias - 1) } : {}),
				}]);
			}
			for (const [k, insumo] of insumos.entries()) {
				await u.inserir('producao', 'ajuste_empenho', [{ PRODUCAO: op, PRODUTO: insumo, ITEM: k + 1, QUANTIDADE: (k + 1) * qtd * 2, UTILIZADO: 0 }]);
			}
		}
		// Totais do pedido = soma dos itens (o cabeçalho copiado trazia os totais do pedido modelo)
		totalPedido = Math.round(totalPedido * 100) / 100;
		await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET TOTAL_PRODUTOS = ?, VAL_PROD_MANIP = ?, DESC_PROD = 0, TOTAL_SERVICOS = 0, DESC_SERV = 0,
			VALOR_FRETE = 0, TOTAL_GERAL = ? WHERE CODIGO = ?`, [totalPedido, totalPedido, totalPedido, pedido]);
	}
	// Edição direta na grid (PUT /previsao_carregamento/...), como o usuário faria: gera o histórico simplificado
	await u.api('PUT', '/previsao_carregamento/data_programada', { pedido: pedidos['PVC-205'], produto: prod['PVC-POR1'], data: u.dia(1) });
	await u.api('PUT', '/previsao_carregamento/data_programada', { pedido: pedidos['PVC-205'], produto: prod['PVC-POR1'], data: u.dia(4) });
	await u.api('PUT', '/previsao_carregamento/survey', { pedido: pedidos['PVC-201'], data: u.dia(-28) });

	if (ctx && ctx.contagem) ctx.contagem['previsão de carregamento'] = `${PEDIDOS.length} pedidos, ${ops} OPs`;
	return { pedidos, ops };
}

module.exports = { gerar };

if (require.main === module) {
	gerar().then((r) => console.log('Previsão de carregamento:', JSON.stringify(r))).then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
