const publico = require('../../databases/sq_publico');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const notificacao = require('../../utils/notificacao');
const { entreTabelas } = require('../../services/precos');
const { exigir, carregar, pk, paraLog, consultar, executar, LOG, COLUNAS_PRECO, COLUNAS_DESCMAX } = require('./tabela_preco_cadastro')._interno;

/*
 * Tabelas de preços > Mais ações entre tabelas (menu de contexto do desktop, TabPrecos.pas): copiar para outras tabelas,
 * atualizar pela tabela base e atualizar as dependentes. Exigem a permissão de alterar (024.03). Os preços são gravados
 * só por services/precos/entre_tabelas.js. Com muitos produtos o trabalho segue em segundo plano e o sino avisa.
 *
 * Correções em relação ao desktop: copiar não leva a marca de padrão nem de consulta (o desktop deixava duas tabelas
 * padrão), não cria dependência circular nem de dois níveis, e grava tudo ou nada.
 */

const LIMITE_NA_HORA = 1000;
const MAX_DESTINOS = 30;
const limiteNaHora = () => Number(process.env.PRECOS_LIMITE_NA_HORA) || LIMITE_NA_HORA;
const milhar = (n) => Number(n || 0).toLocaleString('pt-BR');
const plural = (n, um, varios) => `${milhar(n)} ${n === 1 ? um : varios}`;

class ErroAcao extends Error {
	constructor(status, message, erros = [message]) { super(message); this.status = status; this.erros = erros; }
}

/** Tabelas com uma ação em andamento, por empresa: a segunda chamada espera a primeira terminar. */
const ocupadas = bancoEmpresa.porEmpresa(() => new Set());
function reservar(tabelas) {
	const emUso = ocupadas();
	const presa = tabelas.find((t) => emUso.has(pk(t.codigo)));
	if (presa) throw new ErroAcao(409, `A tabela "${presa.descricao}" já está sendo atualizada. Aguarde o aviso de conclusão.`);
	const codigos = tabelas.map((t) => pk(t.codigo));
	codigos.forEach((c) => emUso.add(c));
	return () => codigos.forEach((c) => emUso.delete(c));
}

/** Rota com a permissão de alterar, a tabela já carregada (404 se não for visível) e o tratamento dos erros. */
const rota = (acao, executarRota) => async (req, res) => {
	try {
		if (!await exigir(req, res, 'alterar', acao)) return;
		const tabela = await carregar(req, pk(req.params.id));
		if (!tabela) throw new ErroAcao(404, 'Tabela de preços não encontrada.');
		await executarRota(req, res, tabela);
	} catch (erro) {
		if (erro instanceof ErroAcao) return res.status(erro.status).json({ message: erro.message, erros: erro.erros });
		console.error(`Tabela de preços (${acao}):`, erro);
		if (!res.headersSent) res.status(500).json({ message: `Erro ao ${acao}.` });
	}
};

/**
 * Roda `trabalho` (que devolve { mensagem, falhas, ...dados }) na hora ou, passando do limite, em segundo plano com aviso no sino.
 * As tabelas ficam reservadas até o fim.
 */
async function rodar(req, res, { titulo, tabelas, produtos, trabalho }) {
	const liberar = reservar(tabelas);
	if (produtos <= limiteNaHora()) {
		try {
			const { mensagem, falhas = [], ...dados } = await trabalho();
			if (falhas.length) return res.status(500).json({ message: `${mensagem} Parte dos produtos não foi processada: ${falhas.slice(0, 5).join('; ')}`, erros: falhas });
			return res.json({ message: mensagem, segundo_plano: false, ...dados });
		} finally { liberar(); }
	}
	let id;
	try {
		id = await notificacao.criar(Number(req.userId) || 0, { tipo: 'PROCESSAMENTO', titulo, situacao: 'P', link: 'purchase/price_tables', mensagem: `Em processamento: ${plural(produtos, 'preço', 'preços')}.` });
	} catch (erro) { liberar(); throw erro; }
	res.status(202).json({ message: `São ${plural(produtos, 'preço', 'preços')}: a atualização segue em segundo plano. O sino avisa quando terminar.`, segundo_plano: true, notificacao: id });
	setImmediate(async () => {
		try {
			const { mensagem, falhas = [] } = await trabalho();
			await notificacao.concluir(id, { situacao: falhas.length ? 'E' : 'C', titulo: `${titulo}: ${falhas.length ? 'concluído com falhas' : 'concluído'}`, mensagem: `${mensagem}${falhas.length ? ` Não processados: ${falhas.slice(0, 30).join('; ')}` : ''}` });
		} catch (erro) {
			console.error(`${titulo}:`, erro);
			await notificacao.concluir(id, { situacao: 'E', titulo: `${titulo}: não concluído`, mensagem: 'Ocorreu um erro e a atualização parou. Tente de novo ou fale com o suporte.' }).catch((e) => console.error('Tabela de preços (notificação):', e));
		} finally { liberar(); }
	});
	return undefined;
}

/* ---------- Atualizar pela base e atualizar as dependentes ---------- */

const reajusteTexto = (t) => paraLog(t).reajuste;

/** Atualiza cada dependente pela base e registra na auditoria de cada uma. */
async function atualizar(req, dependentes, base) {
	const totais = { alterados: 0, falhas: [] };
	for (const t of dependentes) {
		const r = await entreTabelas.atualizarPelaBase({ tabela: pk(t.codigo), base: pk(base.codigo) }, { usuario: req.userId });
		totais.alterados += r.alterados;
		totais.falhas.push(...r.falhas.map((f) => `${t.descricao}, ${f}`));
		await auditoria.registrar(req, {
			...LOG, rotulos: { precos: 'Preços' }, registroId: pk(t.codigo), acao: 'A', antes: { precos: '' },
			depois: { precos: `${plural(r.alterados, 'produto atualizado', 'produtos atualizados')} pela tabela base ${base.descricao} (reajuste de ${reajusteTexto(t)})` },
			descricao: `${t.descricao} (preços atualizados pela tabela base)`,
		});
	}
	return totais;
}

/** POST /tabela_preco_cadastro/:id/atualizar_base — refaz os preços da tabela pela tabela base. */
module.exports.atualizarBase = rota('atualizar a tabela pela tabela base', async (req, res, tabela) => {
	if (!Number(pk(tabela.tabela_base_id))) throw new ErroAcao(422, 'Esta tabela não tem tabela base. Informe a tabela base no cadastro antes de atualizar.');
	const base = await carregar(null, pk(tabela.tabela_base_id));
	if (!base) throw new ErroAcao(422, 'A tabela base desta tabela não existe mais. Escolha outra no cadastro.');
	await rodar(req, res, {
		titulo: `Atualizar "${tabela.descricao}" pela tabela base`, tabelas: [tabela], produtos: base.produtos,
		trabalho: async () => {
			const { alterados, falhas } = await atualizar(req, [tabela], base);
			return { alterados, falhas, mensagem: alterados ? `${plural(alterados, 'preço atualizado', 'preços atualizados')} em "${tabela.descricao}" pela tabela base "${base.descricao}".` : `Os preços de "${tabela.descricao}" já estavam de acordo com a tabela base.` };
		},
	});
});

/** POST /tabela_preco_cadastro/:id/atualizar_dependentes — refaz os preços das tabelas que usam esta como base. */
module.exports.atualizarDependentes = rota('atualizar as tabelas dependentes', async (req, res, tabela) => {
	const dependentes = await Promise.all(tabela.dependentes_lista.map((d) => carregar(null, pk(d.codigo))));
	if (!dependentes.length) throw new ErroAcao(422, 'Nenhuma tabela usa esta como tabela base.');
	await rodar(req, res, {
		titulo: `Atualizar as dependentes de "${tabela.descricao}"`, tabelas: dependentes, produtos: tabela.produtos * dependentes.length,
		trabalho: async () => {
			const { alterados, falhas } = await atualizar(req, dependentes, tabela);
			const nomes = dependentes.map((d) => `"${d.descricao}"`).join(', ');
			return { alterados, falhas, tabelas: dependentes.length, mensagem: alterados ? `${plural(alterados, 'preço atualizado', 'preços atualizados')} em ${plural(dependentes.length, 'tabela dependente', 'tabelas dependentes')}: ${nomes}.` : `Os preços das dependentes já estavam de acordo com esta tabela: ${nomes}.` };
		},
	});
});

/* ---------- Copiar para ---------- */

/** Por que uma tabela não pode receber a cópia ('' quando pode): a dependência é de um nível só e nunca circular. */
function impedimento(origem, destino) {
	const baseDaOrigem = pk(origem.tabela_base_id);
	if (pk(destino.codigo) === pk(origem.codigo)) return 'é a própria tabela copiada';
	if (baseDaOrigem && baseDaOrigem === pk(destino.codigo)) return 'é a tabela base da tabela copiada';
	if (baseDaOrigem && destino.dependentes > 0) return 'é base de outras tabelas, e a tabela copiada tem tabela base (só um nível de dependência)';
	return '';
}

async function lerDestinos(req, origem) {
	const codigos = [...new Set([].concat((req.body && req.body.tabelas) || []).map(pk).filter(Boolean))];
	if (!codigos.length) throw new ErroAcao(422, 'Escolha ao menos uma tabela para receber a cópia.');
	if (codigos.length > MAX_DESTINOS) throw new ErroAcao(422, `Escolha até ${MAX_DESTINOS} tabelas por vez.`);
	const destinos = await Promise.all(codigos.map((c) => carregar(req, c)));
	const faltam = codigos.filter((c, i) => !destinos[i]);
	if (faltam.length) throw new ErroAcao(404, `Tabela(s) de preços não encontrada(s): ${faltam.join(', ')}.`);
	const erros = destinos.map((d) => [d, impedimento(origem, d)]).filter(([, motivo]) => motivo).map(([d, motivo]) => `"${d.descricao}" ${motivo}`);
	if (erros.length) throw new ErroAcao(422, `Nenhuma tabela foi alterada. ${erros.join('; ')}.`, erros);
	return destinos;
}

/** Regras da origem no destino: ajustes, periodicidade, tabela base e níveis; as dependentes do destino herdam os ajustes. */
async function copiarRegras(origem, destino, transaction) {
	const repl = { origem, destino };
	await executar(`UPDATE tab_precos d JOIN tab_precos o ON o.CODIGO = :origem SET d.AJUSTE_CUSTO = o.AJUSTE_CUSTO, d.AJUSTE_DESC = o.AJUSTE_DESC, d.FORMULA = o.FORMULA,
		d.PERIODICIDADE = COALESCE(o.PERIODICIDADE, 0), d.TABELA_BASE_ID = o.TABELA_BASE_ID, d.TIPO_REAJUSTE_TABELA_BASE = o.TIPO_REAJUSTE_TABELA_BASE,
		d.PERCENTUAL_REAJUSTE_TABELA_BASE = o.PERCENTUAL_REAJUSTE_TABELA_BASE, d.VALOR_REAJUSTE_TABELA_BASE = o.VALOR_REAJUSTE_TABELA_BASE WHERE d.CODIGO = :destino`, repl, transaction);
	await executar('UPDATE tab_precos x JOIN tab_precos o ON o.CODIGO = :origem SET x.AJUSTE_CUSTO = o.AJUSTE_CUSTO, x.AJUSTE_DESC = o.AJUSTE_DESC WHERE x.TABELA_BASE_ID = :destino', repl, transaction);
	await executar('DELETE FROM tab_precos_niveis WHERE TAB_PRECO = :destino', repl, transaction);
	await executar(`INSERT INTO tab_precos_niveis (DESCRICAO, TAB_PRECO, DATA_CADASTRO, LBV_PADRAO, NIVEL)
		SELECT DESCRICAO, :destino, DATA_CADASTRO, LBV_PADRAO, NIVEL FROM tab_precos_niveis WHERE TAB_PRECO = :origem`, repl, transaction);
}

/** Copia para todos os destinos numa transação; depois registra a auditoria e avisa as integrações. */
async function copiarParaTodas(req, origem, destinos, comDescontos) {
	const mudancas = await publico.transaction(async (transaction) => {
		const lista = [];
		for (const d of destinos) {
			await copiarRegras(pk(origem.codigo), pk(d.codigo), transaction);
			lista.push(await entreTabelas.copiarPrecos(pk(origem.codigo), pk(d.codigo), {
				colunasPreco: COLUNAS_PRECO, colunasDesconto: comDescontos ? COLUNAS_DESCMAX : [], transaction, usuario: req.userId,
			}));
		}
		return lista;
	});
	const rotulos = { ...LOG.rotulos, precos: 'Preços' };
	for (const [i, d] of destinos.entries()) {
		const codigo = pk(d.codigo);
		await auditoria.registrar(req, {
			...LOG, rotulos, registroId: codigo, acao: 'A', antes: { ...paraLog(d), precos: '' },
			depois: { ...paraLog(await carregar(null, codigo)), precos: `Copiados da tabela ${origem.codigo} - ${origem.descricao}: ${plural(mudancas[i].length, 'produto mudou', 'produtos mudaram')}${comDescontos ? ', com os descontos máximos' : ''}` },
			descricao: `${d.descricao} (cópia da tabela ${origem.codigo} - ${origem.descricao})`,
		});
		await require('../../services/integracao/mercos/enfileirar').aoGravar('TABELA_PRECO', codigo);
		await entreTabelas.avisarIntegracoes(mudancas[i], codigo);
	}
	return mudancas.reduce((s, m) => s + m.length, 0);
}

/** POST /tabela_preco_cadastro/:id/copiar — { tabelas: [códigos], descontos: 'S'|'N' } */
module.exports.copiar = rota('copiar a tabela de preços', async (req, res, origem) => {
	const destinos = await lerDestinos(req, origem);
	const comDescontos = String((req.body && req.body.descontos) || '').toUpperCase() === 'S';
	await rodar(req, res, {
		titulo: `Copiar "${origem.descricao}" para ${plural(destinos.length, 'tabela', 'tabelas')}`, tabelas: [origem, ...destinos], produtos: origem.produtos * destinos.length,
		trabalho: async () => {
			const alterados = await copiarParaTodas(req, origem, destinos, comDescontos);
			return { alterados, tabelas: destinos.length, mensagem: `"${origem.descricao}" copiada para ${destinos.map((d) => `"${d.descricao}"`).join(', ')}: ${plural(alterados, 'preço mudou', 'preços mudaram')}.` };
		},
	});
});

module.exports._interno = { impedimento, MAX_DESTINOS };
