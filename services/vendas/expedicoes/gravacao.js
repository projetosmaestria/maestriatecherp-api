const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação das expedições (CadExpedicao.pas e o Excluir de Expedicoes.pas do desktop), cada ação numa transação.
 * Diferenças de propósito:
 *   - a nota que já está em outra expedição é recusada (409); o desktop só a escondia da grid, e a mesma nota aberta
 *     em duas telas ia para as duas expedições;
 *   - a nota precisa continuar elegível (não cancelada, de transação de saída com expedição) e ser de empresa liberada
 *     para o usuário: o desktop gravava a lista de ordenação mesmo que a nota tivesse sido cancelada depois da busca;
 *   - responsável, vendedor, transportadora (fornecedor de atividade "P"), veículo da transportadora e características
 *     são conferidos no banco; o desktop revalidava a transportadora errada (a do filtro) e gravava código inválido;
 *   - a sequência de entrega é a ordem da lista de notas (1, 2, 3...), sem buracos nem repetidos;
 *   - o código da expedição nova vem do INSERT (o desktop procurava a última expedição com os mesmos dados);
 *   - alterar confere de novo se a expedição ainda está aguardando entrega.
 */

// Data e hora local da API, como o desktop grava (o NOW() do servidor MySQL está em UTC)
const agora = () => { const a = b.agora(); return `${a.data} ${a.hora}`; };
const DATA_ZERO_DELPHI = '1899-12-30 00:00:00';

/** Confere no banco os cadastros apontados pela expedição. Lança 422 com todos os problemas. */
async function conferirCadastros(tr, c) {
	const p = [];
	const existe = async (sql, repl) => (await b.consultar(sql, repl, tr)).length > 0;
	if (!await existe(`SELECT 1 FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: c.RESPONSAVEL })) p.push(`Responsável ${c.RESPONSAVEL} não encontrado.`);
	if (c.VENDEDOR && !await existe(`SELECT 1 FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: c.VENDEDOR })) p.push(`Vendedor ${c.VENDEDOR} não encontrado.`);
	if (c.TRANSPORTADORA && !await existe(`SELECT 1 FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c AND ATIV_EMPR = 'P'`, { c: c.TRANSPORTADORA })) {
		p.push(`Transportadora ${c.TRANSPORTADORA} não encontrada (o fornecedor precisa ter a atividade "Prestadora de serviços", como no MaestriaTech desktop).`);
	}
	if (c.VEICULO && !await existe(`SELECT 1 FROM ${b.PUB()}.cad_veic WHERE CODIGO = :v AND TRANSPORTADORA = :t`, { v: c.VEICULO, t: c.TRANSPORTADORA })) {
		p.push('O veículo escolhido não é da transportadora da expedição.');
	}
	for (const [coluna, tipo, rotulo] of [['CARACTERISTICA_PESO', 'PESO', 'de peso'], ['CARACTERISTICA_VOLUME', 'VOLUME', 'de volume']]) {
		if (c[coluna] && !await existe(`SELECT 1 FROM ${b.PUB()}.caracteristicas WHERE CODIGO = :c AND UTILIZADA_CALCULO_${tipo} = 'S'`, { c: c[coluna] })) {
			p.push(`Característica ${rotulo} ${c[coluna]} não encontrada.`);
		}
	}
	if (p.length) throw regras.erro(422, p.join(' '), p);
}

/**
 * Liga à expedição exatamente as notas da lista, na ordem (sequência 1, 2, 3...). As notas que já estavam nela
 * continuam aceitas mesmo fora das regras de elegibilidade de hoje (ex.: transação alterada depois). Devolve
 * { incluidas, retiradas }.
 */
async function definirNotas(tr, codigo, notas, filiaisNota = '') {
	const e = await consulta.estrutura(tr);
	const atuais = (await b.consultar(`SELECT FATUR AS f FROM ${b.PRI()}.fatur_exped WHERE EXPED = :codigo`, { codigo }, tr)).map((x) => Number(x.f));
	const linhas = await b.consultar(`SELECT N.CODIGO AS codigo, N.NUMERO_NF AS numero, N.CANCELADA AS cancelada, N.ERRO_GRAV AS erro,
			T.ENT_SAI AS ent_sai, T.PRODUTOS AS produtos, T.EXPEDICAO AS expedicao, (1 = 1 ${filiaisNota}) AS liberada
		FROM ${b.PRI()}.cad_nf N LEFT JOIN ${b.PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
		WHERE N.CODIGO IN (:notas) FOR UPDATE`, { notas }, tr);
	const porCodigo = new Map(linhas.map((l) => [Number(l.codigo), l]));
	const problemas = [];
	const faltam = notas.filter((n) => !porCodigo.has(n));
	if (faltam.length) problemas.push(`Faturamento(s) ${faltam.join(', ')} não encontrado(s).`);
	for (const n of notas) {
		const l = porCodigo.get(n);
		if (!l || atuais.includes(n)) continue;
		if (!Number(l.liberada)) problemas.push(`A nota ${l.numero} é de empresa não liberada para você.`);
		else if (l.cancelada !== 'N' || l.erro !== 'N') problemas.push(`A nota ${l.numero} está cancelada ou com erro de gravação.`);
		else if (l.ent_sai !== 'S' || l.produtos !== 'S' || l.expedicao !== 'S') problemas.push(`A transação da nota ${l.numero} não gera expedição (saída com produtos e "Expedição" marcada).`);
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
	const emOutra = await b.consultar(`SELECT fe.FATUR AS nota, fe.EXPED AS expedicao, n.NUMERO_NF AS numero FROM ${b.PRI()}.fatur_exped fe
		LEFT JOIN ${b.PRI()}.cad_nf n ON n.CODIGO = fe.FATUR WHERE fe.FATUR IN (:notas) AND fe.EXPED <> :codigo ORDER BY fe.FATUR FOR UPDATE`, { notas, codigo }, tr);
	if (emOutra.length) throw regras.erro(409, `Já estão em outra expedição: ${emOutra.map((x) => `nota ${x.numero} (expedição ${x.expedicao})`).join(', ')}.`);
	await b.executar(`DELETE FROM ${b.PRI()}.fatur_exped WHERE EXPED = :codigo`, { codigo }, tr);
	const valores = notas.map((nota, i) => (e.sequencia ? `(${nota}, ${codigo}, ${i + 1})` : `(${nota}, ${codigo})`));
	for (let i = 0; i < valores.length; i += 500) {
		await b.executar(`INSERT INTO ${b.PRI()}.fatur_exped (FATUR, EXPED${e.sequencia ? ', SEQUENCIA' : ''}) VALUES ${valores.slice(i, i + 500).join(', ')}`, {}, tr);
	}
	return { incluidas: notas.filter((n) => !atuais.includes(n)), retiradas: atuais.filter((n) => !notas.includes(n)) };
}

/**
 * Grava a expedição (nova sem `codigo`). `filiaisNota`: condição das empresas liberadas sobre N.FILIAL. `transacao`:
 * a de quem chama (senão abre uma). Devolve { antes, depois, notas: { incluidas, retiradas } } (para o log).
 */
async function gravar(codigo, dados, filiaisNota = '', { transacao = null } = {}) {
	const exp = regras.normalizar(dados);
	return b.emTransacao(transacao, async (tr) => {
		const e = await consulta.estrutura(tr);
		const gravada = codigo ? await consulta.bruta(codigo, tr, { travar: true }) : null;
		if (codigo && !gravada) throw regras.erro(404, `Expedição ${codigo} não encontrada.`);
		if (gravada) regras.exigir('alterar', gravada);
		await conferirCadastros(tr, exp.colunas);
		const antes = gravada ? await consulta.ler(codigo, tr) : null;
		const colunas = Object.keys(exp.colunas).filter((k) => e.colunas.has(k));
		const valores = Object.fromEntries(colunas.map((k) => [k, exp.colunas[k]]));
		let id = gravada ? Number(gravada.CODIGO) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PRI()}.expedicoes SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')} WHERE CODIGO = :id`, { ...valores, id }, tr);
		} else {
			// Como o desktop: início, término e cancelamento com a data zero do Delphi (30/12/1899), aguardando entrega
			id = Number(await b.inserir(`INSERT INTO ${b.PRI()}.expedicoes (${colunas.map((k) => `\`${k}\``).join(', ')}, DATA_HORA_CADASTRO, DATA_HORA_INICIO, DATA_HORA_TERMINO, DATA_HORA_CANCEL, SITUACAO)
				VALUES (${colunas.map((k) => `:${k}`).join(', ')}, :agora, :zero, :zero, :zero, 'A')`, { ...valores, agora: agora(), zero: DATA_ZERO_DELPHI }, tr));
		}
		const notas = await definirNotas(tr, id, exp.notas, filiaisNota);
		return { antes, depois: await consulta.ler(id, tr), notas };
	});
}

/**
 * Exclui as expedições (tudo ou nada): só as que estão aguardando entrega, com as notas ligadas (como o desktop, as
 * notas não mudam de situação). Devolve as excluídas (para o log).
 */
async function excluir(codigos, { transacao = null } = {}) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma expedição.');
	return b.emTransacao(transacao, async (tr) => {
		const e = await consulta.estrutura(tr);
		const alvos = [];
		for (const codigo of lista) {
			const bruta = await consulta.bruta(codigo, tr, { travar: true });
			if (!bruta) throw regras.erro(404, `Expedição ${codigo} não encontrada.`);
			regras.exigir('excluir', bruta);
			alvos.push(await consulta.ler(codigo, tr));
		}
		for (const r of alvos) {
			// Volumes separados no desktop: a chave estrangeira impediria a exclusão
			if (e.volumes) await b.executar(`DELETE FROM ${b.PRI()}.expedicoes_volumes WHERE EXPEDICAO_ID = :c`, { c: r.codigo }, tr);
			await b.executar(`DELETE FROM ${b.PRI()}.fatur_exped WHERE EXPED = :c`, { c: r.codigo }, tr);
			await b.executar(`DELETE FROM ${b.PRI()}.expedicoes WHERE CODIGO = :c`, { c: r.codigo }, tr);
		}
		return alvos;
	});
}

module.exports = { gravar, excluir, definirNotas, conferirCadastros };
