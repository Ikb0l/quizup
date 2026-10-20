// Run from the deployed Nakama version's source tree with -mod=vendor.
// This deliberately uses its native DFA compiler, not Go/JavaScript regexp.
package main

import (
  "encoding/json"
  "os"
  "github.com/blevesearch/vellum/regexp"
)

type Sample struct { Value string; Expected bool }
type Case struct { Name string; Pattern string; Samples []Sample }
func main() {
  var cases []Case
  if err := json.NewDecoder(os.Stdin).Decode(&cases); err != nil { panic(err) }
  for _, c := range cases {
    automaton, err := regexp.New(c.Pattern)
    message := ""
    if err != nil { message = err.Error() } else {
      for _, sample := range c.Samples {
        state := automaton.Start()
        for _, b := range []byte(sample.Value) { state = automaton.Accept(state, b) }
        if automaton.IsMatch(state) != sample.Expected { message = "Wrong native match: " + sample.Value; break }
      }
    }
    json.NewEncoder(os.Stdout).Encode(map[string]interface{}{"name": c.Name, "error": message})
  }
}
