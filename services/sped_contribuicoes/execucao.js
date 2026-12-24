const fs = require('fs');
const path = require('path');
const b = require('../fiscal/dfe/banco');
const bancoEmpresa = require('../../utils/banco_empresa');
const notificacao = require('../../utils/notificacao');
const { caminhoAbsoluto } = require('../sped_fiscal/execucao');
const { paraLatin1 } = require('../sped_fiscal/escritor');
const { periodo } = require('../sped_fiscal/motor');
const { Lista } = require('../sped_fiscal/validacao');
const { raizLiberada, competencia, ErroSpedContrib } = require('./cadastro');
const { consultar } = require('./informados');
const { REGIME, r2, texto, cst2 } = require('./regras');
const T = require('./tabelas');
const leiaute = require('./leiaute');
const validacao = require('./validacao');
const geracao = require('./geracao');

/*
 * SPED PIS/COFINS: o que a tela pede (docs/sped_contribuicoes/04_tela.md).
 *
 *   validar(req, corpo)   monta o arquivo em memória e devolve bloqueios, avisos, a apuração e as listas da conferência
 *                         (natureza dos créditos e fretes), sem gravar nada;
 *   iniciar(req, corpo)   abre a geração e responde na hora; o arquivo é montado depois (setImmediate, na mesma empresa) e o
 *                         sino avisa. Com bloqueios a geração termina com erro e a lista deles.
 *
 * O arquivo fica fora da pasta pública, na mesma base do SPED Fiscal (SPED_ARQUIVOS_PASTA), em <prefixo>/pis_cofins/<raiz>/.
 */

const LINK = 'accounting/sped_contributions';
const TIPO = 'SPED_PIS_COFINS';
const NOMES_REGIME = { [REGIME.NAO_CUMULATIVO]: 'NAO_CUMULATIVO', [REGIME.CUMULATIVO]: 'CUMULATIVO', [REGIME.AMBOS]: 'AMBOS' };
const CONTADOR = ['nome', 'cpf', 'crc', 'cnpj', 'cep', 'endereco', 'numero', 'complemento', 'bairro', 'fone', 'fax', 'email', 'codMun'];
const MAX_ESCOLHAS = 5000;
const objeto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const escolhas = (v, ler) => Object.fromEntries(Object.entries(objeto(v)).slice(0, MAX_ESCOLHAS).map(ler).filter(Boolean));

/** Opções aceitas da tela, conferidas; o resto é ignorado. */
function lerOpcoes(bruto) {
	const o = objeto(bruto);
	const saida = {
		apropriacao: String(o.apropriacao) === '1' ? '1' : '2',
		dispensaEcd: [true, 'S', 'true', 1, '1'].includes(o.dispensaEcd),
		naturezas: escolhas(o.naturezas, ([k, v]) => (/^\d+(\|\d+)?$/.test(k) && T.NATUREZAS_CREDITO[cst2(v)] ? [k, cst2(v)] : null)),
		fretes: escolhas(o.fretes, ([k, v]) => (/^\d+$/.test(k) && T.NATUREZAS_FRETE[texto(objeto(v).indNatFrt)] ? [k, { indNatFrt: texto(v.indNatFrt), cst: cst2(v.cst) || '50' }] : null)),
	};
	const regime = Object.keys(NOMES_REGIME).find((k) => NOMES_REGIME[k] === texto(o.regime).toUpperCase());
	if (regime) saida.regime = regime;
	if (T.ATIVIDADES[texto(o.atividade)]) saida.atividade = texto(o.atividade);
	const contador = Object.fromEntries(CONTADOR.filter((c) => o.contador && texto(o.contador[c])).map((c) => [c, texto(o.contador[c]).slice(0, 255)]));
	if (Object.keys(contador).length) saida.contador = contador;
	return saida;
}

/** Pessoa jurídica, mês, finalidade e opções do corpo da requisição. */
async function lerPedido(req, corpo = {}) {
	const [ano, mes] = [Number(corpo.ano), Number(corpo.mes)];
	if (!Number.isInteger(ano) || ano < 2000 || ano > 2099 || !Number.isInteger(mes) || mes < 1 || mes > 12) throw new ErroSpedContrib('invalido', 'Informe o ano e o mês.');
	const alvo = await raizLiberada(req, corpo.filial);
	const finalidade = texto(corpo.finalidade).toUpperCase() || 'ORIGINAL';
	if (!geracao.FINALIDADES[finalidade]) throw new ErroSpedContrib('invalido', 'Escolha entre original e retificadora.');
	const reciboAnterior = finalidade === 'RETIFICADORA' ? geracao.lerRecibo(corpo.recibo_anterior) : '';
	const { dtIni, dtFin } = periodo(ano, mes);
	return { raiz: alvo.raiz, filial: alvo.matriz, filiais: alvo.filiais, ano, mes, dtIni, dtFin, finalidade, reciboAnterior, opcoes: lerOpcoes(corpo.opcoes), usuario: Number(req.userId) || null };
}

/** O saldo inicial é do fim de um mês: só os meses seguintes a ele podem ser gerados. */
async function conferirSaldoInicial(raiz, dtIni, bloqueios) {
	const [l] = await consultar(`SELECT DATE_FORMAT(MAX(COMPETENCIA_ARQUIVO), '%Y-%m-%d') mes FROM ${bancoEmpresa.banco('principal')}.sped_contrib_credito WHERE RAIZ_CNPJ = :raiz AND ORIGEM = 'SALDO_INICIAL'`, { raiz });
	if (!l || !l.mes || l.mes < competencia(dtIni)) return bloqueios;
	const lista = new Lista(validacao.REGISTROS);
	lista.add('1100', `O saldo inicial dos créditos é de ${geracao.mesAno(l.mes.slice(0, 4), l.mes.slice(5, 7))}: gere só os meses seguintes ou corrija o mês do saldo.`);
	return [...bloqueios, ...lista.lista()];
}

async function montar(g) {
	const v = await validacao.validar({ filial: g.filial, ano: g.ano, mes: g.mes, opcoes: { ...g.opcoes, finalidade: g.finalidade === 'RETIFICADORA' ? '1' : '0', reciboAnterior: g.reciboAnterior } });
	return { ...v, bloqueios: await conferirSaldoInicial(g.raiz, g.dtIni, v.bloqueios) };
}

/** Nome dos clientes ('C12') e fornecedores ('F7') das listas da conferência. */
async function lerNomes(linhas) {
	const nomes = new Map();
	const pub = bancoEmpresa.banco('publico');
	for (const [letra, sql] of [['C', `SELECT CODIGO, TRIM(NOME) NOME FROM ${pub}.cad_clie`], ['F', `SELECT CODIGO, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) NOME FROM ${pub}.cad_forn`]]) {
		const codigos = [...new Set(linhas.filter((l) => l.participante[0] === letra).map((l) => Number(l.participante.slice(1))).filter((c) => c > 0))];
		if (codigos.length) for (const p of await b.consultar(`${sql} WHERE CODIGO IN (:codigos)`, { codigos })) nomes.set(`${letra}${p.CODIGO}`, p.NOME);
	}
	return linhas.map((l) => ({ ...l, participante: nomes.get(l.participante) || '' }));
}

/** O resumo que fica guardado e aparece na prévia (sem as listas nota a nota). */
function resumir(r) {
	const s = r.resumo;
	return {
		documentos: s.documentos, notas: s.notas, excluidas: s.excluidas, receita_bruta: s.receitaBruta, apuracao: s.apuracao || {},
		receitas: Object.entries(s.receitas).sort().map(([cst, v]) => ({ cst, ...v })),
		creditos: Object.entries(s.creditos).sort().map(([k, v]) => { const [cst, natureza] = k.split('|'); return { cst, natureza, natureza_nome: T.NATUREZAS_CREDITO[natureza] || '', ...v }; }),
		saldos: r.saldos.map((x) => ({ origem: x.origem.slice(0, 7), tributo: x.tributo, codigo: x.codigo, codigo_nome: T.nomeCredito(x.codigo), saldo: r2(x.saldo) })),
		fretes_sem_credito: s.fretesSemCredito.length,
	};
}

/** Validação prévia: não grava nada. */
async function validar(req, corpo) {
	const g = await lerPedido(req, corpo);
	const v = await montar(g);
	const r = v.resultado;
	const [creditos, fretes] = [r.resumo.creditosConferiveis, [...r.resumo.fretesMarcados.map((f) => ({ ...f, marcado: true })), ...r.resumo.fretesSemCredito.map((f) => ({ ...f, marcado: false }))]];
	return {
		pode_gerar: !v.bloqueios.length, bloqueios: v.bloqueios, avisos: v.avisos, regime: NOMES_REGIME[r.regime], versao_leiaute: r.codVer, linhas: r.qtdLinhas, resumo: resumir(r),
		creditos: await lerNomes(creditos), fretes: await lerNomes(fretes), naturezas_faltando: r.resumo.naturezasFaltando || [],
	};
}

const listar = (bloqueios) => bloqueios.slice(0, 20).map((x) => `- ${x.grupo}: ${x.mensagem}${x.quantidade > 1 ? ` (${x.quantidade})` : ''}`).join('\n');
const avisar = (g, situacao, titulo, mensagem) => (g.usuario
	? notificacao.criar(g.usuario, { tipo: TIPO, titulo: `SPED PIS/COFINS ${geracao.mesAno(g.ano, g.mes)}: ${titulo}`, mensagem: mensagem.slice(0, 2000), link: LINK, situacao, registroTabela: 'sped_contrib_geracao', registroId: g.id }).catch(() => null)
	: null);

/** Monta, grava em disco e conclui. Roda em segundo plano: nunca lança. */
async function processar(g) {
	let destino = null;
	try {
		const v = await montar(g);
		const r = v.resultado;
		if (v.bloqueios.length) {
			const mensagem = `O arquivo não foi gerado: ${v.bloqueios.length} problema(s) impedem a geração.`;
			await geracao.falhar(g.id, { mensagem, bloqueios: v.bloqueios, avisos: v.avisos });
			await avisar(g, 'E', 'não gerado', `${mensagem}\n${listar(v.bloqueios)}`);
			return { situacao: 'ERRO', bloqueios: v.bloqueios };
		}
		const conteudo = paraLatin1(r.texto);
		const cnpj = r.registros.find((x) => x.REG === '0000').CNPJ;
		const nome = `SPED_PIS_COFINS_${cnpj}_${g.ano}${String(g.mes).padStart(2, '0')}_${g.finalidade}_${g.id}.txt`;
		const arquivo = path.join(String(bancoEmpresa.prefixo() || 'sax'), 'pis_cofins', g.raiz, nome);
		destino = caminhoAbsoluto(arquivo);
		fs.mkdirSync(path.dirname(destino), { recursive: true });
		fs.writeFileSync(destino, conteudo);
		const { PIS, COFINS } = r.resumo.apuracao;
		const { regerar } = await geracao.concluir(g, { arquivo, nome, conteudo, linhas: r.qtdLinhas, regime: NOMES_REGIME[r.regime], pis: PIS.aPagar, cofins: COFINS.aPagar, saldos: r.saldos, totais: { registros: r.totais, resumo: resumir(r), avisos: v.avisos, estoque: r.estoque || null } });
		const refazer = regerar ? ` O arquivo de ${geracao.mesAno(regerar.slice(0, 4), regerar.slice(5, 7))} partiu do saldo de créditos antigo. Se o saldo mudou, gere de novo a partir dele.` : '';
		await avisar(g, 'C', 'arquivo pronto', `Arquivo ${nome} gerado com ${r.qtdLinhas} linhas${v.avisos.length ? ` e ${v.avisos.length} aviso(s) para conferir` : ''}. Baixe em Contábil e Escrita > SPED > Gerar SPED PIS/COFINS.${refazer}`);
		return { situacao: 'CONCLUIDA', arquivo, regerar };
	} catch (erro) {
		console.error('[sped_contribuicoes] geração', g.id, erro);
		if (destino) fs.rmSync(destino, { force: true }); // o arquivo sem a geração concluída não serve
		const conhecido = erro instanceof ErroSpedContrib || erro.tipo === 'leiaute';
		const mensagem = conhecido ? erro.message : 'Erro inesperado ao montar o arquivo. Tente de novo; se continuar, avise o suporte.';
		await geracao.falhar(g.id, { mensagem }).catch(() => null);
		await avisar(g, 'E', 'erro na geração', mensagem);
		return { situacao: 'ERRO', erro: erro.message };
	}
}

/** Abre a geração e dispara o processamento. Devolve { id, geracao, tarefa } (a rota não espera a tarefa). */
async function iniciar(req, corpo) {
	const g = await lerPedido(req, corpo);
	if (g.finalidade === 'RETIFICADORA' && !g.reciboAnterior) throw new ErroSpedContrib('invalido', 'Informe o recibo do arquivo que a retificadora substitui.');
	const { codVer } = await leiaute.doPeriodo(g.dtFin);
	g.id = await geracao.abrir({ ...g, codVer });
	const tarefa = new Promise((ok) => { setImmediate(() => processar(g).then(ok)); });
	return { id: g.id, geracao: g, tarefa };
}

/** Arquivo de uma geração concluída: { nome, conteudo } | { faltando: true } | null (sem arquivo). */
function lerArquivo(g) {
	if (!g.ARQUIVO || !['CONCLUIDA', 'TRANSMITIDA'].includes(g.SITUACAO)) return null;
	const abs = caminhoAbsoluto(g.ARQUIVO);
	return fs.existsSync(abs) ? { nome: g.NOME_ARQUIVO, conteudo: fs.readFileSync(abs) } : { faltando: true };
}

module.exports = { lerOpcoes, validar, iniciar, processar, lerArquivo, NOMES_REGIME, LINK };
