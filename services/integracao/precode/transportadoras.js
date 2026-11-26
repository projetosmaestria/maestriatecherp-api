const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const { URLS } = require('./tabelas');
const empresas = require('./empresas');

/*
 * Transportadoras Precode (uFrmTransportadoraPrecode do desktop): as transportadoras da Precode da empresa (GET
 * /erp/transportadora) e o fornecedor do SAX ligado a cada uma (publico.transportadora_precode: EMPRESA_ID,
 * FORNECEDOR_ID, PRECODE_ID). É esse vínculo que a importação de pedidos usa para achar a transportadora.
 *
 * Diferenças do desktop (erros corrigidos):
 * - Gravação numa transação e com o estado da tela: o desktop gravava linha a linha e, nas linhas sem vínculo, criava
 *   um registro com fornecedor 0 a cada gravação (os registros com fornecedor 0 da empresa são limpos).
 * - O mesmo fornecedor não fica ligado a duas transportadoras da Precode (o desktop só avisava ao escolher).
 * - Vínculo de transportadora que não veio mais da Precode aparece na lista, em vez de sumir da tela.
 */

async function vinculos(filial, tr = null) {
	return b.consultar(`SELECT t.ID id, t.PRECODE_ID precode, t.FORNECEDOR_ID fornecedor, f.RAZAO_SOCIAL fornecedor_nome, f.NOME_FANTASIA fornecedor_apelido
		FROM ${b.PUB()}.transportadora_precode t LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = t.FORNECEDOR_ID
		WHERE t.EMPRESA_ID = :e AND t.FORNECEDOR_ID > 0 ORDER BY t.PRECODE_ID`, { e: filial }, tr);
}

/** Transportadoras da Precode com o fornecedor ligado. */
async function listar(filial, ctx, api) {
	const empresa = await empresas.empresa(filial, ctx);
	const json = await api.get(empresa, URLS.transportadoras);
	const daPrecode = [];
	for (const t of Array.isArray(json.transportadora) ? json.transportadora : []) {
		const codigo = String(Number(t.codigo) || '');
		if (codigo && !daPrecode.some((x) => x.precode === codigo)) daPrecode.push({ precode: codigo, nome: regras.texto(t.nome) });
	}
	const ligados = await vinculos(empresa.filial);
	const linha = (precode, nome, sobra = false) => {
		const v = ligados.find((x) => String(x.precode) === precode);
		return {
			precode, nome, fora_da_precode: sobra, fornecedor: v ? Number(v.fornecedor) : 0,
			fornecedor_nome: v ? regras.texto(v.fornecedor_apelido) || regras.texto(v.fornecedor_nome) || `Fornecedor ${v.fornecedor}` : '',
		};
	};
	const linhas = daPrecode.map((t) => linha(t.precode, t.nome));
	for (const v of ligados) {
		if (!linhas.some((l) => l.precode === String(v.precode))) linhas.push(linha(String(v.precode), '', true));
	}
	return { empresa: empresas.paraTela(empresa), linhas };
}

/** Grava os vínculos da tela ([{ precode, fornecedor }]; fornecedor 0 = sem vínculo). */
async function gravar(filial, lista, ctx, { transaction = null } = {}) {
	const pedidos = regras.lerVinculos(lista, { campoPrecode: 'precode', campoSax: 'fornecedor', nomeSax: 'O fornecedor' });
	if (pedidos.some((v) => !/^\d+$/.test(v.precode))) throw new ErroBaixa(422, 'Código de transportadora da Precode inválido.');
	return b.emTransacao(transaction, async (tr) => {
		const empresa = await empresas.empresa(filial, ctx, tr);
		const fornecedores = pedidos.filter((v) => v.sax).map((v) => v.sax);
		if (fornecedores.length) {
			const achados = await b.consultar(`SELECT CODIGO c FROM ${b.PUB()}.cad_forn WHERE CODIGO IN (:l)`, { l: fornecedores }, tr);
			const faltam = fornecedores.filter((c) => !achados.some((a) => Number(a.c) === c));
			if (faltam.length) throw new ErroBaixa(422, `Fornecedor(es) não encontrado(s): ${faltam.join(', ')}.`);
		}
		const antes = await vinculos(empresa.filial, tr);
		const codigos = pedidos.map((v) => Number(v.precode));
		await b.executar(`DELETE FROM ${b.PUB()}.transportadora_precode WHERE EMPRESA_ID = :e
			AND (FORNECEDOR_ID = 0 ${codigos.length ? 'OR PRECODE_ID IN (:codigos)' : ''} ${fornecedores.length ? 'OR FORNECEDOR_ID IN (:fornecedores)' : ''})`,
		{ e: empresa.filial, codigos, fornecedores }, tr);
		for (const v of pedidos.filter((x) => x.sax)) {
			await b.inserir(`INSERT INTO ${b.PUB()}.transportadora_precode (EMPRESA_ID, FORNECEDOR_ID, PRECODE_ID) VALUES (:e, :f, :p)`,
				{ e: empresa.filial, f: v.sax, p: Number(v.precode) }, tr);
		}
		const depois = await vinculos(empresa.filial, tr);
		return { empresa: empresa.filial, antes, depois };
	});
}

module.exports = { listar, gravar, vinculos };
