// Vendas > Controle de Sucata: lançamentos diretos pela API demo (o histórico tem inclusões e alterações reais) e dois
// lançamentos de faturamento por SQL (no sistema eles são gerados pela nota fiscal do desktop).
//   - 3 clientes com créditos e débitos nos últimos 3 meses, nas empresas 1 e 2;
//   - aceitos e não aceitos (aceite em lote pela API), um com o vencimento alterado e um alterado depois de gravado;
//   - um lançamento de faturamento ligado a uma nota do cliente, quando a base tem nota de saída para ele.
// Roda depois de financeiro_cadastros.js (cotações de sucata). Também pode rodar sozinho contra uma base demo já gerada:
//   DEMO_API=http://localhost:3030 node demo/dados/controle_sucata.js
const u = require('./util');

async function gerar(ctx) {
	if (!(await u.existeTabela('principal', 'lancamento_sucata'))) return ctx.avisos.push('Controle de Sucata: o banco demo não tem a tabela lancamento_sucata.');
	const clientes = await u.sql(`SELECT c.CODIGO AS codigo, c.VENDEDOR AS vendedor FROM ${u.T('publico', 'cad_clie')} c
		WHERE c.VENDEDOR > 0 AND EXISTS (SELECT 1 FROM ${u.T('publico', 'cad_vend')} v WHERE v.CODIGO = c.VENDEDOR) ORDER BY c.CODIGO LIMIT 3`);
	if (clientes.length < 3) return ctx.avisos.push('Controle de Sucata: a base demo precisa de 3 clientes com vendedor.');
	const empresas = (await u.sql(`SELECT FILIAL AS f FROM ${u.T('principal', 'empresas')} ORDER BY FILIAL LIMIT 2`)).map((e) => Number(e.f));
	const emp2 = empresas[1] || empresas[0];

	// [cliente, empresa, movimento, quantidade, dias atrás, descrição, observação]
	const LANCAMENTOS = [
		[0, empresas[0], 'CREDITO', 1250, 80, 'Retorno de baterias usadas', 'Coletadas na obra do cliente.'],
		[0, empresas[0], 'DEBITO', 400, 62, 'Abatimento na compra de baterias novas', ''],
		[0, empresas[0], 'CREDITO', 820.5, 35, 'Retorno de sucata de chumbo', ''],
		[0, emp2, 'DEBITO', 300, 12, 'Abatimento no pedido da filial', 'Combinado com o comprador por telefone.'],
		[1, empresas[0], 'CREDITO', 2100, 55, 'Retorno de baterias automotivas', ''],
		[1, empresas[0], 'DEBITO', 950, 20, 'Abatimento na nota de venda', ''],
		[1, empresas[0], 'CREDITO', 610, 4, 'Retorno de sucata (coleta semanal)', ''],
		[2, emp2, 'CREDITO', 480, 40, 'Retorno de baterias estacionárias', ''],
		[2, emp2, 'DEBITO', 480, 8, 'Abatimento total do saldo', ''],
		[2, empresas[0], 'CREDITO', 150.25, 1, 'Retorno avulso no balcão', 'Pesado na balança da loja.'],
	];
	const ids = [];
	for (const [c, empresa, movimento, quantidade, dias, descricao, observacao] of LANCAMENTOS) {
		const cli = clientes[c];
		const r = await u.api('POST', '/controle_sucata/', {
			empresa, cliente: cli.codigo, vendedor: cli.vendedor, movimento, quantidade, valor_cotacao: 2.35, utilizar_cotacao: 'S',
			valor: Math.round(quantidade * 2.35 * 100) / 100, data: u.dia(-dias), vencimento: u.dia(-dias + 30), descricao, observacao,
		});
		ids.push(u.idDe(r));
	}
	// Um lançamento corrigido depois de gravado (aparece no histórico)
	await u.api('PUT', `/controle_sucata/${ids[2]}`, {
		empresa: empresas[0], cliente: clientes[0].codigo, vendedor: clientes[0].vendedor, movimento: 'CREDITO', quantidade: 860, valor_cotacao: 2.35,
		utilizar_cotacao: 'S', valor: 2021, data: u.dia(-35), vencimento: u.dia(-5), descricao: 'Retorno de sucata de chumbo', observacao: 'Peso corrigido na conferência.',
	});
	// Aceite em lote dos mais antigos; um vencimento alterado
	await u.api('POST', '/controle_sucata/acoes/aceitar', { ids: [ids[0], ids[1], ids[2], ids[4], ids[5], ids[7], ids[8]] });
	await u.api('PUT', `/controle_sucata/${ids[1]}/vencimento`, { vencimento: u.dia(15) });
	// Um filtro avançado salvo para todos (aparece em "Filtros salvos" no print da wiki)
	await u.api('POST', '/filtro_salvo', {
		tela: 'controle_sucata', nome: 'Créditos acima de 1.000', compartilhado: 'S',
		definicao: { op: 'E', itens: [{ campo: 'movimento', operador: 'em', valor: ['CREDITO'] }, { campo: 'quantidade', operador: 'maior', valor: 1000 }] },
	});

	// Lançamento de faturamento (gerado pela nota no desktop): por SQL, ligado a uma nota de saída do cliente, se houver
	const [nf] = await u.sql(`SELECT CODIGO AS codigo, DATA_EMISSAO AS emissao, FILIAL AS filial FROM ${u.T('principal', 'cad_nf')}
		WHERE CLI_FOR = 'C' AND CODIGO_CLI_FOR = ? ORDER BY CODIGO DESC LIMIT 1`, [clientes[1].codigo]).catch(() => []);
	let faturamento = 0;
	if (nf) {
		const data = String(nf.emissao).slice(0, 10);
		await u.inserir('principal', 'lancamento_sucata', [{
			EMPRESA_ID: Number(nf.filial) || empresas[0], FATURAMENTO_ID: nf.codigo, TIPO_DOCUMENTO: 'FATURAMENTO', CLIENTE_ID: clientes[1].codigo,
			USUARIO_VENDEDOR_ID: clientes[1].vendedor, TIPO_MOVIMENTO: 'DEBITO', DATA_LANCAMENTO: `${data} 10:00:00`, QUANTIDADE: 350, VALOR: 822.5,
			VALOR_COTACAO: 2.35, DESCRICAO: 'Sucata abatida na nota fiscal', DATA_FATURAMENTO: data, ACEITE: 'S', USUARIO_ID: 1,
			DATA_HORA_LANCAMENTO: `${data} 10:00:00`, DATA_VENCIMENTO_ORIGINAL: data, DATA_VENCIMENTO_ALTERADO: data, UTILIZAR_COTACAO: 'S',
		}]);
		faturamento = 1;
	} else {
		ctx.avisos.push('Controle de Sucata: sem nota de saída do cliente para o lançamento de faturamento.');
	}
	ctx.contagem['Controle de Sucata'] = LANCAMENTOS.length + faturamento;
}

module.exports = { gerar };

if (require.main === module) {
	(async () => {
		const ctx = { avisos: [], contagem: {} };
		await u.prepararApi();
		await gerar(ctx);
		console.log(ctx.contagem, ctx.avisos, u.falhas);
		await u.fechar();
	})().catch(async (e) => { console.error(e.message); await u.fechar(); process.exit(1); });
}
