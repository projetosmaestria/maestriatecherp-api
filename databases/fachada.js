const Sequelize = require('sequelize');
const bancoEmpresa = require('../utils/banco_empresa');
const conexoes = require('./conexoes_empresa');

/*
 * Fachada dos bancos para várias empresas numa só API.
 *
 * Os models continuam escritos como sempre (`database.define(...)` no require, associações logo abaixo),
 * mas `database` é uma fachada: define() só registra a definição e devolve um Proxy. Cada uso do model
 * (findAll, create, query...) vai para o model real da empresa da requisição (utils/banco_empresa.js),
 * criado na primeira vez com as mesmas associações. O mesmo vale para database.query/transaction.
 *
 * O Sequelize 5 usa promises do Bluebird, que perdem o contexto da requisição (AsyncLocalStorage) quando
 * a resposta do MySQL chega: asyncHooks faz cada .then() rodar no contexto de quem o registrou.
 */
Sequelize.Promise.config({ asyncHooks: true });

const FACHADA = Symbol('modeloFachada');

// Registro em ordem de tudo o que os models fazem no require; cada empresa repete a mesma sequência
const operacoes = [];
let proximoId = 1;

// Rotinas que rodam uma vez para cada empresa, na primeira consulta dela (ex.: sync de tabelas novas)
const aoAbrir = [];
const aoAbrirEmpresa = (rotina) => { aoAbrir.push(rotina); };

// Chamadas de configuração do model (no require), repetidas em cada empresa
const CONFIGURACAO = new Set(['belongsTo', 'hasMany', 'hasOne', 'belongsToMany', 'removeAttribute', 'addHook', 'removeHook', 'addScope', 'hook']);
const ehConfiguracao = (prop) => typeof prop === 'string' && (CONFIGURACAO.has(prop) || /^(before|after)[A-Z]/.test(prop));

// Estáticos do Sequelize liberados sem empresa (ex.: database.QueryTypes no topo de um arquivo)
const ESTATICOS = new Set(['QueryTypes', 'Op', 'literal', 'fn', 'col', 'where', 'and', 'or', 'cast', 'json', 'Sequelize']);

const ehPlano = (v) => v !== null && typeof v === 'object' && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

// Troca os Proxies de model pelos models reais da empresa (include: [{ model }], through, references...).
// Copia objetos e listas simples para o Sequelize não alterar a definição registrada.
function desembrulhar(valor, conjunto, copiar = false, vistos = new WeakSet()) {
    if (typeof valor === 'function' && valor[FACHADA]) return conjunto.modelos.get(valor[FACHADA]);
    if (Array.isArray(valor) || ehPlano(valor)) {
        if (vistos.has(valor)) return valor;
        vistos.add(valor);
        let mudou = copiar;
        const novo = Array.isArray(valor) ? [] : Object.create(Object.getPrototypeOf(valor));
        for (const chave of Reflect.ownKeys(valor)) {
            const item = valor[chave];
            const trocado = desembrulhar(item, conjunto, copiar, vistos);
            if (trocado !== item) mudou = true;
            novo[chave] = trocado;
        }
        return mudou ? novo : valor;
    }
    return valor;
}

function aplicar(conjunto, op) {
    if (op.tipo === 'define') {
        const atributos = desembrulhar(op.atributos, conjunto, true);
        const opcoes = desembrulhar(op.opcoes, conjunto, true);
        conjunto.modelos.set(op.id, conjunto.sequelize(op.sufixo).define(op.nome, atributos, opcoes));
        return;
    }
    const real = conjunto.modelos.get(op.id);
    if (op.tipo === 'chamada') real[op.metodo](...desembrulhar(op.args, conjunto, true));
    else if (op.tipo === 'prototipo') real.prototype[op.prop] = op.valor;
    else if (op.tipo === 'estatico') real[op.prop] = op.valor;
}

function conjuntoAtual() {
    const conjunto = conexoes.obter(bancoEmpresa.atual());
    while (conjunto.aplicadas < operacoes.length) {
        aplicar(conjunto, operacoes[conjunto.aplicadas]);
        conjunto.aplicadas++;
    }
    while (conjunto.rotinas < aoAbrir.length) {
        aoAbrir[conjunto.rotinas++]();
    }
    return conjunto;
}

// Função que repassa a chamada ao objeto real da empresa, com os models do argumento já trocados
function repassar(real, valor, conjunto) {
    if (typeof valor !== 'function') return valor;
    return function (...args) {
        return valor.apply(real, desembrulhar(args, conjunto));
    };
}

function criarModelo(sufixo, nome, atributos, opcoes) {
    const id = proximoId++;
    operacoes.push({ tipo: 'define', id, sufixo, nome, atributos, opcoes: opcoes || {} });

    const real = () => conjuntoAtual().modelos.get(id);

    // Model.prototype.toJSON = ... no require: vale para o model de todas as empresas
    const prototipo = new Proxy({}, {
        get: (_, prop) => real().prototype[prop],
        set: (_, prop, valor) => {
            operacoes.push({ tipo: 'prototipo', id, prop, valor });
            return true;
        },
    });

    return new Proxy(function ModeloFachada() {}, {
        get(_, prop) {
            if (prop === FACHADA) return id;
            if (prop === 'prototype') return prototipo;
            if (ehConfiguracao(prop)) {
                return (...args) => { operacoes.push({ tipo: 'chamada', id, metodo: prop, args }); };
            }
            const conjunto = conjuntoAtual();
            const modelo = conjunto.modelos.get(id);
            return repassar(modelo, modelo[prop], conjunto);
        },
        set(_, prop, valor) {
            operacoes.push({ tipo: 'estatico', id, prop, valor });
            return true;
        },
        has: (_, prop) => prop in real(),
        construct(_, args) {
            const conjunto = conjuntoAtual();
            return new (conjunto.modelos.get(id))(...desembrulhar(args, conjunto));
        },
    });
}

/** Fachada de um dos bancos da empresa: criar('principal') -> ${prefixo}_principal */
function criar(sufixo) {
    return new Proxy({}, {
        get(_, prop) {
            if (prop === 'define') return (nome, atributos, opcoes) => criarModelo(sufixo, nome, atributos, opcoes);
            if (ESTATICOS.has(prop)) return Sequelize[prop];
            const conjunto = conjuntoAtual();
            const sequelize = conjunto.sequelize(sufixo);
            return repassar(sequelize, sequelize[prop], conjunto);
        },
    });
}

module.exports = { criar, aoAbrirEmpresa };
