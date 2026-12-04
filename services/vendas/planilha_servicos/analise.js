const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const { UF_CODIGO } = require('./tabelas');

/*
 * Confronto da planilha com o SAX antes de importar (o btnImportarExcelClick do cadastro, linha a linha): pedido já
 * importado em outra planilha, serviço (cad_serv.APLICACAO), cliente da coluna "nova filial", centro de custo, projeto e
 * o código IBGE da cidade.
 *
 * Como no desktop: o serviço é procurado por "contém" na aplicação (preferindo a aplicação igual), centro de custo e
 * projeto não encontrados ficam sem (só aviso) e o cliente sugerido é o da primeira linha.
 * Diferenças: o desktop parava na primeira linha com problema; aqui a prévia mostra todas. Cidade sem código IBGE é
 * erro (no desktop a gravação falhava inteira).
 */

async function porTexto(valores, consultar) {
	const m = new Map();
	for (const v of [...new Set(valores.filter(Boolean))]) m.set(v, await consultar(v));
	return m;
}

async function analisar(linhas, tr = null) {
	const PRI = b.PRI(); const PUB = b.PUB();
	const pedidos = [...new Set(linhas.map((l) => l.pedido).filter(Boolean))];
	const importados = new Map();
	for (let i = 0; i < pedidos.length; i += 1000) {
		const r = await b.consultar(`SELECT PEDIDO pedido, MIN(ID_PLANILHA) planilha FROM ${PRI}.importacao_planilha_servicos_itens WHERE PEDIDO IN (:p) GROUP BY PEDIDO`, { p: pedidos.slice(i, i + 1000) }, tr);
		for (const x of r) importados.set(String(x.pedido), Number(x.planilha));
	}
	const servicos = await porTexto(linhas.map((l) => l.servico), async (s) => {
		const [r] = await b.consultar(`SELECT CODIGO codigo, APLICACAO nome FROM ${PUB}.cad_serv WHERE APLICACAO LIKE :t ORDER BY APLICACAO = :s DESC, CODIGO LIMIT 1`, { t: `%${s}%`, s }, tr);
		return r || null;
	});
	const clientes = await porTexto(linhas.map((l) => l.cliente), async (c) => {
		if (!/^\d+$/.test(c)) return null;
		const [r] = await b.consultar(`SELECT CODIGO codigo, NOME nome FROM ${PUB}.cad_clie WHERE CODIGO = :c`, { c: Number(c) }, tr);
		return r || null;
	});
	const centros = await porTexto(linhas.map((l) => l.centro_custo), async (n) => {
		const [r] = await b.consultar(`SELECT CODIGO codigo FROM ${PRI}.centro_custo WHERE TRIM(NOME) = :n ORDER BY CODIGO LIMIT 1`, { n }, tr);
		return r ? Number(r.codigo) : 0;
	});
	const projetos = await porTexto(linhas.map((l) => l.projeto), async (n) => {
		const [r] = await b.consultar(`SELECT ID_PROJETO codigo FROM ${PUB}.projeto WHERE TRIM(DESCRICAO) = :n ORDER BY ID_PROJETO LIMIT 1`, { n }, tr);
		return r ? Number(r.codigo) : 0;
	});
	const cidades = await porTexto(linhas.map((l) => (l.cidade && l.estado ? `${l.estado}|${l.cidade}` : '')), async (k) => {
		const [uf, nome] = k.split('|');
		if (!UF_CODIGO[uf]) return 0;
		const [r] = await b.consultar(`SELECT CODIGO_IBGE ibge FROM ${PUB}.municipios WHERE UF = :uf AND NOME = :nome ORDER BY ID LIMIT 1`, { uf: String(UF_CODIGO[uf]), nome }, tr);
		return r ? Number(r.ibge) || 0 : 0;
	});

	const primeiro = linhas.find((l) => l.cliente);
	const clienteSugerido = primeiro ? clientes.get(primeiro.cliente) : null;
	const saida = linhas.map((l) => {
		const r = { ...l, erros: [...l.erros], avisos: [...l.avisos] };
		if (importados.has(l.pedido)) r.erros.push(`pedido já importado na planilha ${importados.get(l.pedido)}`);
		const s = servicos.get(l.servico);
		if (!s) r.erros.push(`serviço "${l.servico}" não encontrado no MaestriaTech (cadastre o serviço com essa aplicação)`);
		r.servico_sax = s ? Number(s.codigo) : 0;
		r.servico_nome = s ? s.nome : '';
		if (l.cliente && !clientes.get(l.cliente)) r.erros.push(`cliente ${l.cliente} (nova filial) não encontrado no MaestriaTech`);
		else if (clienteSugerido && l.cliente && l.cliente !== primeiro.cliente) r.avisos.push(`cliente ${l.cliente} diferente da primeira linha: a planilha é faturada para um cliente só`);
		r.centro_custo_id = l.centro_custo ? centros.get(l.centro_custo) || 0 : 0;
		if (l.centro_custo && !r.centro_custo_id) r.avisos.push(`centro de custo "${l.centro_custo}" não encontrado`);
		r.projeto_id = l.projeto ? projetos.get(l.projeto) || 0 : 0;
		if (l.projeto && !r.projeto_id) r.avisos.push(`projeto "${l.projeto}" não encontrado`);
		r.ibge = l.cidade && l.estado ? cidades.get(`${l.estado}|${l.cidade}`) || 0 : 0;
		if (l.cidade && !r.ibge) r.erros.push(`cidade ${l.cidade}${l.estado ? `/${l.estado}` : ' (sem UF)'} não encontrada no cadastro de municípios`);
		r.situacao = r.erros.length ? 'erro' : 'ok';
		return r;
	});
	const ok = saida.filter((l) => l.situacao === 'ok');
	return {
		linhas: saida,
		cliente: clienteSugerido ? { codigo: Number(clienteSugerido.codigo), nome: clienteSugerido.nome } : null,
		contrato: (linhas.find((l) => l.contrato) || {}).contrato || '',
		nova_filial: primeiro ? primeiro.cliente : '',
		resumo: {
			linhas: saida.length, erros: saida.length - ok.length, avisos: saida.filter((l) => l.avisos.length).length,
			pedidos: new Set(saida.map((l) => l.pedido)).size, total: regras.numero(saida.reduce((s, l) => s + l.valor, 0).toFixed(2)),
		},
	};
}

module.exports = { analisar };
